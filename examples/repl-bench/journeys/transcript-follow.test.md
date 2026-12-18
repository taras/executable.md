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
              <Bench.TranscriptArrivals stage="pinned" />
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
              <Bench.TranscriptArrivals stage="jump" />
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
              <Bench.TranscriptArrivals stage="following" />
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
          <Terminal.WaitForText text="Ready for Round 2" />
          <Terminal.Region name="transcript"><Terminal.WaitForText text="[A] parcel-first" /></Terminal.Region>

          <Let as="batch" value={Array.from({length:14},(_,n)=>String(n))} />
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={'<AgentProvider name="log" defaultAgent="Codex"><Session name="log">' + batch.map(n => '<Prompt text="parcel-'+n+'" />').join("") + "</Session></AgentProvider>"} />
          <Terminal.WaitForText text="Submit" as="submit" />
          <Terminal.Click at={submit} />
          <Terminal.WaitForText text="Ready for Round 3" />
          <Terminal.Region name="transcript">
            <Terminal.WaitForText text="[A] parcel-13" />
            <Terminal.WaitForText text="jump to latest" present={false} />
          </Terminal.Region>
          <Terminal.WaitForText text="Sessions" as="sessionsTab" />
          <Terminal.Click at={sessionsTab} />
          <Terminal.WaitForText text="Codex · log" />
          <Terminal.WaitForText text="Transcript" as="tab" />
          <Terminal.Click at={tab} />
          <Terminal.WaitForText text="> Transcript" />
          <Terminal.Region name="transcript">
            <Terminal.Key key="ArrowDown" />
            <Terminal.WaitForText text="> ── Round 1" />
            <Terminal.Key key="ArrowDown" />
            <Terminal.WaitForText text="> [A] parcel-first" />
            <Terminal.WaitForText text="[A] parcel-first" as="pin" />
          </Terminal.Region>

          <Let as="batch" value={["arrived"]} />
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={'<AgentProvider name="log" defaultAgent="Codex"><Session name="log">' + batch.map(n => '<Prompt text="parcel-'+n+'" />').join("") + "</Session></AgentProvider>"} />
          <Terminal.WaitForText text="Submit" as="submit" />
          <Terminal.Click at={submit} />
          <Terminal.WaitForText text="Ready for Round 4" />
          <Terminal.WaitForText text="[A] parcel-first" at={pin} />
          <Terminal.WaitForText text="jump to latest" count={1} />
        </XMD.Repl>
      </Terminal>
    </TempDir>
  </XMD.Build>
</Test>
