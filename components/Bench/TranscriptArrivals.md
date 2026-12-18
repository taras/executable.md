---
required: [stage]
props:
  stage:
    type: string
    enum: [pinned, jump, following]
---

<Let as="prompts" value={["00","01","02","03","04","05","06","07","08","09","10","11"]} />
<Let as="source" value={"<AgentProvider name=\"log\" defaultAgent=\"Codex\"><Session name=\"log\">" + prompts.map((n) => "<Prompt text=\"event-"+n+"\" />").join("") + "</Session></AgentProvider>"} />
<Repl.Focus.Draft />
<Terminal.Key key="Enter" />
<Terminal.Type text={source} />
<Terminal.WaitForText text="Submit" as="submit" />
<Terminal.Click at={submit} />
<Terminal.WaitForText text="Ready for Round 2" />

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
<Terminal.WaitForText text="Ready for Round 3" />
<Terminal.WaitForText text="[A] event-02" at={older} />
<Terminal.WaitForText text="jump to latest" count={1} />

<Repl.Focus.Draft />
<Terminal.Key key="Enter" />
<Terminal.Type text={"<AgentProvider name=\"log\" defaultAgent=\"Codex\"><Session name=\"log\"><Prompt text=\"event-13\" /></Session></AgentProvider>"} />
<Terminal.WaitForText text="Submit" as="submit13" />
<Terminal.Click at={submit13} />
<Terminal.WaitForText text="Ready for Round 4" />
<Terminal.WaitForText text="[A] event-02" at={older} />
<Terminal.WaitForText text="jump to latest" count={1} />

<If condition={props.stage !== "pinned"}>
  <Terminal.WaitForText text="jump to latest" as="jump" />
  <Terminal.Click at={jump} />
  <Terminal.Region name="transcript"><Terminal.WaitForText text="[A] event-13" /></Terminal.Region>
  <Terminal.WaitForText text="jump to latest" present={false} />
</If>

<If condition={props.stage === "following"}>
  <Repl.Focus.Draft />
  <Terminal.Key key="Enter" />
  <Terminal.Type text={"<AgentProvider name=\"log\" defaultAgent=\"Codex\"><Session name=\"log\"><Prompt text=\"event-14\" /></Session></AgentProvider>"} />
  <Terminal.WaitForText text="Submit" as="submit14" />
  <Terminal.Click at={submit14} />
  <Terminal.WaitForText text="Ready for Round 5" />
  <Terminal.Region name="transcript"><Terminal.WaitForText text="[A] event-14" /></Terminal.Region>
  <Terminal.WaitForText text="jump to latest" present={false} />
</If>
<Terminal.Screenshot name="arrival" />
