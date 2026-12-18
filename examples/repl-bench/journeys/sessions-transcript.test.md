<Cwd as="checkout" />
<Let as="fixtures" value={checkout + "/examples/repl-bench/fixtures"} />

<Test name="The wide conversation pane offers Sessions directly beside Transcript" timeout="60s">
  <TempDir>
    <XMD.Repl columns={160} rows={36} waitTimeout="5s">
      <Terminal.Screenshot name="conversation-tabs" />
      <Terminal.WaitForText text="Sessions" row={1} as="sessions" />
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
        <Terminal.Type text={'<AgentProvider name="parcel-sessions-provider" defaultAgent="codex"><Session name="route review"><Prompt text="Count the northbound parcels. [north]" /></Session><Agent name="claude"><Session name="label proof"><Prompt text="Check north manifest label. [proof]" /></Session></Agent></AgentProvider><Output># North manifest\n\nSix blue cartons are ready.</Output>'} />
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
        <Terminal.WaitForText text="Sessions" row={1} as="sessionsTab" />
        <Terminal.Click at={sessionsTab} />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="── Round 1" as="r1Div" />
          <Terminal.WaitForText text="── Round 2" as="r2Div" />
          <Terminal.WaitForText text="── Round 3" as="r3Div" />
          <Terminal.WaitForText text="── Round 4" as="r4Div" />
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
        <Terminal.Screenshot name="sessions-wide" format="png" as="sessionsWideShot" />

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
          <Terminal.WaitForText text="── Round 1" as="filteredR1" />
          <Terminal.WaitForText text="── Round 2" as="filteredR2" />
          <Terminal.WaitForText text="Read the south manifest." />
          <Terminal.WaitForText text="Compare south depot label." />
          <Terminal.WaitForText text="Confirm the pickup window." />
          <Terminal.WaitForText text="Count the northbound parcels." present={false} />
          <Terminal.WaitForText text="Compare north dispatch label." present={false} />
          {/* Empty filtered group divider stays adjacent to next divider without accumulating gaps */}
          <AssertEquals actual={filteredR2.row - filteredR1.row} expected={1} />
          <Terminal.WaitForText text="stopped: end_turn" present={false} />
          <Terminal.WaitForText text="fixture:codex:" present={false} />
        </Terminal.Region>
        <Terminal.Screenshot name="transcript-filtered-south-wide" format="png" as="filteredWideShot" />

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

        {/* Scenario: Filter the first duplicate (north) by pointer to prove duplicate-name independence & open its wrapped reply */}
        <Terminal.Click at={sessionsTab} />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="Codex · Unnamed session" />
          <Terminal.WaitForText text="── Round 3" as="r3ForNorth" />
          <Terminal.WaitForText text="Codex · route review" row={r3ForNorth.row + 1} as="r3NorthClick" />
        </Terminal.Region>
        <Terminal.Click at={r3NorthClick} />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="Clear" as="northClear" />
          <Terminal.WaitForText text="Codex · route review" row={northClear.row} />
          <Terminal.WaitForText text="Count the northbound parcel" />
          <Terminal.WaitForText text="Compare north dispatch labe" />
          <Terminal.WaitForText text="Read the south manifest." present={false} />
          <Terminal.WaitForText text="Compare south depot label." present={false} />
          {/* Scenario: Inspect an event by origin by activating the wrapped reply row */}
          <Terminal.WaitForText text="The dispatch label matches" as="northWrappedReply" />
        </Terminal.Region>
        <Terminal.Click at={northWrappedReply} />
        <Terminal.WaitForText text="Originating Round  Round 1" />
        <Terminal.WaitForText text="Session identity  fixture:codex:route-north" />
        <Terminal.WaitForText text="[close]" present={false} />
        <Terminal.WaitForText text="‹ Back" as="inspectBack" />
        <Terminal.Screenshot name="event-inspection-wide" format="png" as="inspectWideShot" />
        <Terminal.Click at={inspectBack} />
        <Terminal.WaitForText text="Originating Round  Round 1" present={false} />
        {/* Navigating away from an open event overlay at 160x36 clears it */}
        <Terminal.Click at={northWrappedReply} />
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
          <Terminal.WaitForText text="× Barcode reader" />
          <Terminal.WaitForText text="■ Pickup check interrupted." />
          <Terminal.WaitForText text="stopped: end_turn" present={false} />
          <Terminal.WaitForText text="Private sidekick reply" present={false} />
          <Terminal.WaitForText text="── Round 6" as="r6Visible" />
        </Terminal.Region>
        <Terminal.Screenshot name="transcript-unfiltered-wide" format="png" as="transcriptWideShot" />

        {/* Scroll up to Round 1 to verify [A] agent marker, 1-blank-row separation, multiline adjacency */}
        <Terminal.Scroll at={r6Visible} delta={-48} />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="── Round 1" as="r1Transcript" />
          <Terminal.WaitForText text="[A] Count the northbound parcel" row={r1Transcript.row + 1} as="northPrompt" />
          <Terminal.WaitForText text="I found the dispatch copy" row={northPrompt.row + 1} />
          <Terminal.WaitForText text="The dispatch label matches" />
          <Terminal.WaitForText text="dispatch copy for north" as="northReplyPenultimate" />
          <Terminal.WaitForText text="manifest." row={northReplyPenultimate.row + 1} />
          <Terminal.WaitForText text="[A] Check north manifest label" as="proofPrompt" />
          <AssertEquals actual={proofPrompt.row - (northReplyPenultimate.row + 1)} expected={2} />
        </Terminal.Region>

        {/* Scenario: Preserve the reader's place between tabs & Keep journal ownership when selected Round changes */}
        <Terminal.Click at={sessionsTab} />
        <Terminal.Region name="transcript">
          {/* Sessions remembers its selected/focused row (Round 3 north) and resumes keyboard navigation from it */}
          <Terminal.WaitForText text="Codex · Unnamed session" />
          <Terminal.WaitForText text="── Round 3" as="r3Remembered" />
          <Terminal.WaitForText text="> Codex · route review" row={r3Remembered.row + 1} />
          <Terminal.WaitForText text="── Round 7" as="r7Div" />
        </Terminal.Region>
        <Terminal.Key key="ArrowDown" />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="> Codex · route review" row={r3Remembered.row + 2} />
        </Terminal.Region>
        <Terminal.Click at={r7Div} />
        <Terminal.WaitForText text="Dispatch receipt signed." />
        <Terminal.WaitForText text="Transcript" row={1} as="transcriptTab" />
        <Terminal.Click at={transcriptTab} />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="── Round 1" as="r1Still" />
          <Terminal.WaitForText text="[A] Count the northbound parcel" row={r1Still.row + 1} />
          <Terminal.WaitForText text="Private dispatch note." present={false} />
        </Terminal.Region>

        {/* Scenario: Return to the exact scrolled narrow message at 72x20 (no drawer), plus narrow divider -> Output */}
        <Terminal.Resize columns={72} rows={20} />
        <Terminal.WaitForText text="Sessions" row={1} as="narrowSessionsSurface" />
        <Terminal.Click at={narrowSessionsSurface} />
        <Terminal.WaitForText text="Sessions" row={2} as="narrowSessionsTab" />
        <Terminal.Click at={narrowSessionsTab} />
        <Terminal.WaitForText text="── Round 3" as="narrowR3" />
        <Terminal.WaitForText text="Codex · route review" row={narrowR3.row + 2} as="narrowSouth" />
        <Terminal.Click at={narrowSouth} />
        <Terminal.WaitForText text="Clear" />
        {/* Scroll narrow filtered Transcript so scroll offset > 0 (Round 1 scrolled off top) */}
        <Terminal.WaitForText text="Compare south depot label." as="narrowScrollAnchor" />
        <Terminal.Scroll at={narrowScrollAnchor} delta={4} />
        <Terminal.WaitForText text="── Round 1" present={false} />
        <Terminal.WaitForText text="Compare south depot label." as="narrowSouthMsg" />
        <Terminal.Screenshot name="transcript-filtered-compact" format="png" as="compactBeforeBack" />
        {/* Open recorded message in its owning Round with NO lower-screen details drawer */}
        <Terminal.Click at={narrowSouthMsg} />
        <Terminal.WaitForText text="* Rounds" row={1} />
        <Terminal.WaitForText text="Originating Round  Round 3" />
        <Terminal.WaitForText text="Session identity  fixture:codex:route-south" />
        <Terminal.WaitForText text="[close]" present={false} />
        <Terminal.WaitForText text="‹ Back" as="narrowBack" />
        <Terminal.Click at={narrowBack} />
        {/* Back restores exact filter, focus, and non-zero scrolled screen row */}
        <Terminal.WaitForText text="Clear" />
        <Terminal.WaitForText text="── Round 1" present={false} />
        <Terminal.WaitForText text="> [A] Compare south depot label." row={narrowSouthMsg.row} />
        <Terminal.Screenshot name="transcript-restored-compact" format="png" as="compactAfterBack" />
        {/* Keyboard Enter reopens the exact same event; Escape returns to exact scrolled row */}
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Originating Round  Round 3" />
        <Terminal.WaitForText text="[close]" present={false} />
        <Terminal.Key key="Escape" />
        <Terminal.WaitForText text="Clear" />
        <Terminal.WaitForText text="── Round 1" present={false} />
        <Terminal.WaitForText text="> [A] Compare south depot label." row={narrowSouthMsg.row} />
        {/* Navigating away from an open event overlay at 72x20 clears it */}
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Originating Round  Round 3" />
        <Terminal.WaitForText text="Sidekick" row={1} as="narrowSidekickTab" />
        <Terminal.Click at={narrowSidekickTab} />
        <Terminal.WaitForText text="* Sidekick" row={1} />
        <Terminal.WaitForText text="Private dispatch note." />
        <Terminal.WaitForText text="Originating Round  Round 3" present={false} />
        <Terminal.WaitForText text="Sessions" row={1} as="narrowBackToSessions" />
        <Terminal.Click at={narrowBackToSessions} />
        <Terminal.WaitForText text="Clear" />
        {/* Narrow divider opens its Round's Output */}
        <Terminal.WaitForText text="── Round 6" as="narrowR6Div" />
        <Terminal.Click at={narrowR6Div} />
        <Terminal.WaitForText text="* Rounds" row={1} />
        <Terminal.WaitForText text="Pickup check interrupted." />
        <Terminal.WaitForText text="‹ Back" as="narrowDivBack" />
        <Terminal.Click at={narrowDivBack} />
        <Terminal.WaitForText text="Clear" />

        <Output>
          <Json value={{ sessionsWideShot, filteredWideShot, transcriptWideShot, inspectWideShot, compactBeforeBack, compactAfterBack }} />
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
        <Terminal.WaitForText text="Submit" as="submitBatch" />
        <Terminal.Click at={submitBatch} />
        <Terminal.WaitForText text="1 ✓" row={29} />

        {/* Scroll up in Transcript to pin an older message */}
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="Parcel check 12." as="bottomMsg" />
        </Terminal.Region>
        <Terminal.Scroll at={bottomMsg} delta={-24} />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="Parcel check 01." as="pinnedOld" />
        </Terminal.Region>

        {/* Submit a Round with 3 gated arrivals */}
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={'<AgentProvider name="parcel-sessions-provider" defaultAgent="codex"><Session name="route review"><Prompt text="Dispatch update 1 [north] [gate:arrival-1]" /><Prompt text="Dispatch update 2 [north] [gate:arrival-2]" /><Prompt text="Dispatch update 3 [north] [gate:arrival-3]" /></Session></AgentProvider><Output>Live arrivals settled.</Output>'} />
        <Terminal.WaitForText text="Submit" as="submitLive" />
        <Terminal.Click at={submitLive} />

        {/* Release first arrival while scrolled up -> wait for acknowledgement, older row stays pinned, 1 jump to latest appears */}
        <File path="arrival-1">release</File>
        <Terminal.WaitForText text="Dispatch update 1 acknowledged." />
        <Terminal.WaitForText text="jump to latest" count={1} />
        <Terminal.WaitForText text="jump to latest" as="jumpCue" />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="Parcel check 01." at={pinnedOld} />
        </Terminal.Region>

        {/* Release second arrival -> wait for acknowledgement BEFORE checking pin & single jump control */}
        <File path="arrival-2">release</File>
        <Terminal.WaitForText text="Dispatch update 2 acknowledged." />
        <Terminal.WaitForText text="jump to latest" count={1} />
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="Parcel check 01." at={pinnedOld} />
        </Terminal.Region>
        <Terminal.Screenshot name="transcript-pinned-jump" format="png" as="pinnedShot" />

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
        <Terminal.Screenshot name="transcript-followed-arrival" format="png" as="followedShot" />

        <Output><Json value={{ pinnedShot, followedShot }} /></Output>
      </XMD.Repl>
    </Terminal>
  </TempDir>
</Test>
