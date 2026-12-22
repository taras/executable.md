<Scenario title="Keep an older message pinned through another arrival">
  <Given description="A running terminal records twelve agent prompts with distinct replies.">
    <Cwd as="checkout" />
  </Given>
  <When description="Scroll to an older event and submit two more Rounds.">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <Terminal columns={160} rows={30}>
            <XMD.Repl plugins={[checkout+"/examples/repl-bench/fixtures/transcript-follow.ts"]}>
              <Let as="prompts" value={["00","01","02","03","04","05","06","07","08","09","10","11"]} />
              <Let as="source" value={"<AgentProvider name=\"log\" defaultAgent=\"Codex\"><Session name=\"log\">" + prompts.map((n) => "<Prompt text=\"event-"+n+"\" />").join("") + "</Session></AgentProvider>"} />
              <Repl.Focus.Draft />
              <Terminal.Key key="Enter" />
              <Terminal.Type text={source} />
              <Terminal.WaitForText text="Submit" as="submit" />
              <Terminal.Click at={submit} />
              <Terminal.WaitForText text="1 Live ✓" />
              <Terminal.WaitForText text="XMD REPL" row={0} endOfLine={true} />
              <Terminal.Region name="transcript">
                <Terminal.Scroll at={{column:8,row:8}} delta={-60} />
                <Terminal.WaitForText text="[A] event-00" as="top" />
                <Terminal.Scroll at={top} delta={1} />
                <Terminal.WaitForText text="[A] event-00" present={false} />
                <Terminal.WaitForText text="[A] event-02" as="older" />
              </Terminal.Region>
              <Repl.Focus.Draft />
              <Terminal.Key key="Enter" />
              <Terminal.Type text={"<AgentProvider name=\"log\" defaultAgent=\"Codex\"><Session name=\"log\"><Prompt text=\"event-12\" /></Session></AgentProvider>"} />
              <Terminal.WaitForText text="Submit" as="submit12" />
              <Terminal.Click at={submit12} />
              <Terminal.WaitForText text="2 Live ✓" />
              <Terminal.WaitForText text="XMD REPL" row={0} endOfLine={true} />
              <Terminal.WaitForText text="[A] event-02" at={older} />
              <Terminal.WaitForText text="jump to latest" count={1} />
              <Repl.Focus.Draft />
              <Terminal.Key key="Enter" />
              <Terminal.Type text={"<AgentProvider name=\"log\" defaultAgent=\"Codex\"><Session name=\"log\"><Prompt text=\"event-13\" /></Session></AgentProvider>"} />
              <Terminal.WaitForText text="Submit" as="submit13" />
              <Terminal.Click at={submit13} />
              <Terminal.WaitForText text="3 Live ✓" />
              <Terminal.WaitForText text="XMD REPL" row={0} endOfLine={true} />
              <Terminal.WaitForText text="[A] event-02" at={older} />
              <Terminal.WaitForText text="jump to latest" count={1} />
              <Terminal.Screenshot name="arrival" />
            </XMD.Repl>
          </Terminal>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="The captured cell still holds the older message and exactly one jump control is visible.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/arrival\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <Let as="feed" value={screen.split("\n").map(line => line.split("│")[0]).join("\n")} />
    <AssertEquals actual={feed.includes("[A] event-02")} expected={true} />
    <AssertEquals actual={feed.split("jump to latest").length-1} expected={1} />
  </Then>
</Scenario>

<Scenario title="Resume following new messages">
  <Given description="A running terminal records twelve agent prompts with distinct replies.">
    <Cwd as="checkout" />
  </Given>
  <When description="Activate the jump control after two arrivals.">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <Terminal columns={160} rows={30}>
            <XMD.Repl plugins={[checkout+"/examples/repl-bench/fixtures/transcript-follow.ts"]}>
              <Let as="prompts" value={["00","01","02","03","04","05","06","07","08","09","10","11"]} />
              <Let as="source" value={"<AgentProvider name=\"log\" defaultAgent=\"Codex\"><Session name=\"log\">" + prompts.map((n) => "<Prompt text=\"event-"+n+"\" />").join("") + "</Session></AgentProvider>"} />
              <Repl.Focus.Draft />
              <Terminal.Key key="Enter" />
              <Terminal.Type text={source} />
              <Terminal.WaitForText text="Submit" as="submit" />
              <Terminal.Click at={submit} />
              <Terminal.WaitForText text="1 Live ✓" />
              <Terminal.WaitForText text="XMD REPL" row={0} endOfLine={true} />
              <Terminal.Region name="transcript">
                <Terminal.Scroll at={{column:8,row:8}} delta={-60} />
                <Terminal.WaitForText text="[A] event-00" as="top" />
                <Terminal.Scroll at={top} delta={1} />
                <Terminal.WaitForText text="[A] event-00" present={false} />
                <Terminal.WaitForText text="[A] event-02" as="older" />
              </Terminal.Region>
              <Repl.Focus.Draft />
              <Terminal.Key key="Enter" />
              <Terminal.Type text={"<AgentProvider name=\"log\" defaultAgent=\"Codex\"><Session name=\"log\"><Prompt text=\"event-12\" /></Session></AgentProvider>"} />
              <Terminal.WaitForText text="Submit" as="submit12" />
              <Terminal.Click at={submit12} />
              <Terminal.WaitForText text="2 Live ✓" />
              <Terminal.WaitForText text="XMD REPL" row={0} endOfLine={true} />
              <Terminal.WaitForText text="[A] event-02" at={older} />
              <Terminal.WaitForText text="jump to latest" count={1} />
              <Repl.Focus.Draft />
              <Terminal.Key key="Enter" />
              <Terminal.Type text={"<AgentProvider name=\"log\" defaultAgent=\"Codex\"><Session name=\"log\"><Prompt text=\"event-13\" /></Session></AgentProvider>"} />
              <Terminal.WaitForText text="Submit" as="submit13" />
              <Terminal.Click at={submit13} />
              <Terminal.WaitForText text="3 Live ✓" />
              <Terminal.WaitForText text="XMD REPL" row={0} endOfLine={true} />
              <Terminal.WaitForText text="[A] event-02" at={older} />
              <Terminal.WaitForText text="jump to latest" count={1} />
              <Terminal.WaitForText text="jump to latest" as="jump" />
              <Terminal.Click at={jump} />
              <Terminal.Region name="transcript"><Terminal.WaitForText text="[A] event-13" /></Terminal.Region>
              <Terminal.WaitForText text="jump to latest" present={false} />
              <Terminal.Screenshot name="arrival" />
            </XMD.Repl>
          </Terminal>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="The newest prompt is visible and the jump control has disappeared.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/arrival\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <Let as="feed" value={screen.split("\n").map(line => line.split("│")[0]).join("\n")} />
    <AssertEquals actual={feed.includes("[A] event-13")} expected={true} />
    <AssertEquals actual={feed.split("jump to latest").length-1} expected={0} />
  </Then>
</Scenario>

<Scenario title="Follow a subsequent arrival">
  <Given description="A running terminal records twelve agent prompts with distinct replies.">
    <Cwd as="checkout" />
  </Given>
  <When description="Jump to the latest event and submit one more Round.">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <Terminal columns={160} rows={30}>
            <XMD.Repl plugins={[checkout+"/examples/repl-bench/fixtures/transcript-follow.ts"]}>
              <Let as="prompts" value={["00","01","02","03","04","05","06","07","08","09","10","11"]} />
              <Let as="source" value={"<AgentProvider name=\"log\" defaultAgent=\"Codex\"><Session name=\"log\">" + prompts.map((n) => "<Prompt text=\"event-"+n+"\" />").join("") + "</Session></AgentProvider>"} />
              <Repl.Focus.Draft />
              <Terminal.Key key="Enter" />
              <Terminal.Type text={source} />
              <Terminal.WaitForText text="Submit" as="submit" />
              <Terminal.Click at={submit} />
              <Terminal.WaitForText text="1 Live ✓" />
              <Terminal.WaitForText text="XMD REPL" row={0} endOfLine={true} />
              <Terminal.Region name="transcript">
                <Terminal.Scroll at={{column:8,row:8}} delta={-60} />
                <Terminal.WaitForText text="[A] event-00" as="top" />
                <Terminal.Scroll at={top} delta={1} />
                <Terminal.WaitForText text="[A] event-00" present={false} />
                <Terminal.WaitForText text="[A] event-02" as="older" />
              </Terminal.Region>
              <Repl.Focus.Draft />
              <Terminal.Key key="Enter" />
              <Terminal.Type text={"<AgentProvider name=\"log\" defaultAgent=\"Codex\"><Session name=\"log\"><Prompt text=\"event-12\" /></Session></AgentProvider>"} />
              <Terminal.WaitForText text="Submit" as="submit12" />
              <Terminal.Click at={submit12} />
              <Terminal.WaitForText text="2 Live ✓" />
              <Terminal.WaitForText text="XMD REPL" row={0} endOfLine={true} />
              <Terminal.WaitForText text="[A] event-02" at={older} />
              <Terminal.WaitForText text="jump to latest" count={1} />
              <Repl.Focus.Draft />
              <Terminal.Key key="Enter" />
              <Terminal.Type text={"<AgentProvider name=\"log\" defaultAgent=\"Codex\"><Session name=\"log\"><Prompt text=\"event-13\" /></Session></AgentProvider>"} />
              <Terminal.WaitForText text="Submit" as="submit13" />
              <Terminal.Click at={submit13} />
              <Terminal.WaitForText text="3 Live ✓" />
              <Terminal.WaitForText text="XMD REPL" row={0} endOfLine={true} />
              <Terminal.WaitForText text="[A] event-02" at={older} />
              <Terminal.WaitForText text="jump to latest" count={1} />
              <Terminal.WaitForText text="jump to latest" as="jump" />
              <Terminal.Click at={jump} />
              <Terminal.Region name="transcript"><Terminal.WaitForText text="[A] event-13" /></Terminal.Region>
              <Terminal.WaitForText text="jump to latest" present={false} />
              <Repl.Focus.Draft />
              <Terminal.Key key="Enter" />
              <Terminal.Type text={"<AgentProvider name=\"log\" defaultAgent=\"Codex\"><Session name=\"log\"><Prompt text=\"event-14\" /></Session></AgentProvider>"} />
              <Terminal.WaitForText text="Submit" as="submit14" />
              <Terminal.Click at={submit14} />
              <Terminal.WaitForText text="4 Live ✓" />
              <Terminal.WaitForText text="XMD REPL" row={0} endOfLine={true} />
              <Terminal.Region name="transcript"><Terminal.WaitForText text="[A] event-14" /></Terminal.Region>
              <Terminal.WaitForText text="jump to latest" present={false} />
              <Terminal.Screenshot name="arrival" />
            </XMD.Repl>
          </Terminal>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="The subsequent prompt is visible without scrolling and the jump control stays hidden.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/arrival\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <Let as="feed" value={screen.split("\n").map(line => line.split("│")[0]).join("\n")} />
    <AssertEquals actual={feed.includes("[A] event-14")} expected={true} />
    <AssertEquals actual={feed.split("jump to latest").length-1} expected={0} />
  </Then>
</Scenario>

<Test name="An untouched Transcript follows and an older keyboard selection pins its text" timeout="90s">
  <Cwd as="checkout" />
  <XMD.Build checkout={checkout}>
    <TempDir>
      <Terminal columns={160} rows={30}>
        <XMD.Repl plugins={[checkout+"/examples/repl-bench/fixtures/transcript-follow.ts"]} waitTimeout="8s">
          <Let as="batch" value={["first"]} />
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={'<AgentProvider name="log" defaultAgent="Codex"><Session name="log">' + batch.map(n => '<Prompt text="parcel-'+n+'" />').join("") + "</Session></AgentProvider>"} />
          <Terminal.WaitForText text="Submit" as="submit" />
          <Terminal.Click at={submit} />
          <Terminal.WaitForText text="1 Live ✓" />
          <Terminal.WaitForText text="XMD REPL" row={0} endOfLine={true} />
          <Terminal.Region name="transcript"><Terminal.WaitForText text="[A] parcel-first" /></Terminal.Region>

          <Let as="batch" value={Array.from({length:14},(_,n)=>String(n))} />
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={'<AgentProvider name="log" defaultAgent="Codex"><Session name="log">' + batch.map(n => '<Prompt text="parcel-'+n+'" />').join("") + "</Session></AgentProvider>"} />
          <Terminal.WaitForText text="Submit" as="submit" />
          <Terminal.Click at={submit} />
          <Terminal.WaitForText text="2 Live ✓" />
          <Terminal.WaitForText text="XMD REPL" row={0} endOfLine={true} />
          <Terminal.Region name="transcript">
            <Terminal.WaitForText text="[A] parcel-13" />
            <Terminal.WaitForText text="jump to latest" present={false} />
          </Terminal.Region>
          <Terminal.WaitForText text="Sessions" as="sessionsTab" />
          <Terminal.Click at={sessionsTab} />
          <Terminal.WaitForText text="Codex · log" />
          <Terminal.WaitForText text="Transcript" as="tab" />
          <Terminal.Click at={tab} />
          <Terminal.WaitForText text="Transcript" focused={true} />
          {/* The followed bottom is admitted: parcel-6 is its first focusable row, and no Round divider is mounted */}
          <Terminal.Region name="transcript">
            <Terminal.WaitForText text="[A] parcel-6" as="entry" />
            <Terminal.WaitForText text="[A] parcel-5" present={false} />
            <Terminal.WaitForText text="── Round" present={false} />
            <Terminal.Key key="ArrowDown" />
            <Terminal.WaitForText text="Show token usage" focused={true} />
            <Terminal.Key key="ArrowDown" />
            <Terminal.WaitForText text="[A] parcel-6" focused={true} row={entry.row} />
            <Terminal.WaitForText text="[A] parcel-6" at={entry} />
            <Terminal.WaitForText text="── Round" present={false} />
            <Terminal.Key key="ArrowUp" />
            <Terminal.WaitForText text="[A] parcel-5" focused={true} />
            <Terminal.WaitForText text="[A] parcel-5" as="pin" />
          </Terminal.Region>

          <Let as="batch" value={["arrived"]} />
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={'<AgentProvider name="log" defaultAgent="Codex"><Session name="log">' + batch.map(n => '<Prompt text="parcel-'+n+'" />').join("") + "</Session></AgentProvider>"} />
          <Terminal.WaitForText text="Submit" as="submit" />
          <Terminal.Click at={submit} />
          <Terminal.WaitForText text="3 Live ✓" />
          <Terminal.WaitForText text="XMD REPL" row={0} endOfLine={true} />
          <Terminal.WaitForText text="[A] parcel-5" at={pin} />
          <Terminal.WaitForText text="jump to latest" count={1} />
        </XMD.Repl>
      </Terminal>
    </TempDir>
  </XMD.Build>
</Test>
