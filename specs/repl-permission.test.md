## A live permission request

A Round whose native tool asks for a person's decision presents that request on
a free screen. The drawer opens without activation, shows the provider's own
choices and decides nothing until a person chooses one. Focus starts beside
the choices rather than on one, so a key already in flight decides nothing.

<Test name="A pending Round permission exposes its offered choices without activation" timeout="60s">
  <ReplBench columns={120} rows={30} entryPermissionFixture={true}>
    <Repl.Focus.Draft />
    <ReplBench.Key key="Enter" />
    <ReplBench.Type text={'<AgentProvider name="wheel-permission-fixture" defaultAgent="fixture"><Session name="permission"><Prompt text="many choices" /></Session></AgentProvider>'} />
    <ReplBench.WaitForText text="</AgentProvider>" />
    <ReplBench.Key key="Tab" />
    <ReplBench.Key key="Tab" />
    <ReplBench.WaitForText text=">Submit" />
    <ReplBench.Key key="Enter" />
    <ReplBench.WaitForText text="Choice 00" timeout="5s" />
    <ReplBench.WaitForText text=">Choice" present={false} />
    <ReplBench.WaitForText text="Enter does nothing" present={false} />
    <ReplBench.WaitForText text="Tab regions" present={false} />
    <ReplBench.Key key="Enter" />
    <ReplBench.Key key="Enter" />
    <ReplBench.WaitForText text="Choice 00" />
    <ReplBench.WaitForText text="Ready for Entry 2" present={false} />
    <ReplBench.Key key="ArrowDown" />
    <ReplBench.WaitForText text=">Choice 00" as="first" />
    <ReplBench.WaitForText text="Choice 01" row={first.row} />
    <ReplBench.Key key="ArrowRight" />
    <ReplBench.WaitForText text=">Choice 01" row={first.row} />
    <ReplBench.Key key="ArrowLeft" />
    <ReplBench.WaitForText text=">Choice 00" row={first.row} />
    <ReplBench.WaitForText text="Ready for Entry 2" present={false} />
    <ReplBench.Resize columns={72} rows={20} />
    <ReplBench.WaitForText text="* Sessions" />
    <ReplBench.WaitForText text=">Choice 00" />
    <ReplBench.WaitForText text="times out" present={false} />
    <Each in={[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16]} let="page">
      <ReplBench.Key key="PageDown" />
    </Each>
    <ReplBench.WaitForText text="Choice 99" as="last" />
    <ReplBench.Click at={last} />
    <ReplBench.WaitForText text="Ready for Entry 2" />
    <ReplBench.WaitForText text="Permission prompt completed." />
  </ReplBench>
</Test>

<Test name="Follow consults once per arriving Sidekick request while Submit waits" timeout="180s">
  <Cwd as="checkout" />
  <File path="examples/repl-bench/fixtures/permission-sidekick.cjs" as="sidekickPeer" />
  <TempDir>
    <File path="permission-sidekick.cjs">{sidekickPeer}</File>
    <File path="three-choices">enabled</File>
    <ReplBench columns={160} rows={36} waitTimeout="20s" sidekick-agent="node ./permission-sidekick.cjs" entryPermissionFixture={true} plugins={[checkout + "/examples/repl-bench/lib/audit-permission.ts"]}>
      <ReplBench.Type text="Run the two audit checks together." />
      <ReplBench.Key key="Enter" />
      <File path="submit-A">go</File>
      <ReplBench.WaitForText text="Sidekick is deciding" />
      <Each in={[{columns:120,rows:30},{columns:160,rows:36},{columns:120,rows:30}]} let="size">
        <ReplBench.Resize columns={size.columns} rows={size.rows} />
        <ReplBench.WaitForText text="Sidekick is deciding" />
      </Each>
      <Loop max={300}>
        <File path="sidekick-prompts.jsonl" as="log" />
        <If condition={log.split("\n").filter(line => line.includes("Permission decision request")).length >= 1}><Break /></If>
        <Sleep duration="50ms" />
      </Loop>
      <File path="sidekick-prompts.jsonl" as="log" />
      <Let as="calls" value={log.trim().split("\n").map(line => JSON.parse(line)).filter(one => one.prompt?.startsWith("Permission decision request"))} />
      <AssertEquals actual={calls.length} expected={1} />
      <Let as="data" value={JSON.parse(calls[0].prompt.split("<<<UNTRUSTED_DATA\n")[1].split("\nUNTRUSTED_DATA>>>")[0])} />
      <AssertEquals actual={data.request.options.map(one => one.optionId)} expected={["allow-A","deny-with-note","deny-A"]} />
      <File path="permission-peer.log" as="held" />
      <AssertEquals actual={held} expected="" />
      <File path="ask-B">go</File>
      <Loop max={300}>
        <File path="sidekick-prompts.jsonl" as="log" />
        <If condition={log.split("\n").filter(line => line.includes("Permission decision request")).length >= 2}><Break /></If>
        <Sleep duration="50ms" />
      </Loop>
      <File path="sidekick-prompts.jsonl" as="log" />
      <Let as="calls" value={log.trim().split("\n").map(line => JSON.parse(line)).filter(one => one.prompt?.startsWith("Permission decision request"))} />
      <AssertEquals actual={calls.length} expected={2} />
      <File path="permission-peer.log" as="both" />
      <AssertEquals actual={both} expected="" />
      <Let as="reply" value={JSON.stringify({optionId:"deny-A"})} />
      <File path="release-1">{reply}</File>
      <ReplBench.WaitForText text="Deny once chosen" />
      <ReplBench.WaitForText text="decided by Sidekick" />
      <File path="permission-peer.log" as="first" />
      <AssertEquals actual={first.trim().split("\n").map(line => JSON.parse(line))} expected={[{turn:"audit-A",optionId:"deny-A"}]} />
      <Let as="reply" value={JSON.stringify({optionId:"deny-B"})} />
      <File path="release-2">{reply}</File>
      <ReplBench.WaitForText text="Deny log once chosen" />
      <File path="permission-peer.log" as="finished" />
      <AssertEquals actual={finished.trim().split("\n").map(line => JSON.parse(line))} expected={[{turn:"audit-A",optionId:"deny-A"},{turn:"audit-B",optionId:"deny-B"}]} />
      <File path="sidekick-prompts.jsonl" as="done" />
      <AssertEquals actual={done.split("\n").filter(line => line.includes("Permission decision request")).length} expected={2} />
    </ReplBench>
  </TempDir>
</Test>

<Test name="Follow leaves a person-submitted Round permission for its author" timeout="180s">
  <Cwd as="checkout" />
  <File path="examples/repl-bench/fixtures/permission-sidekick.cjs" as="sidekickPeer" />
  <TempDir>
    <File path="permission-sidekick.cjs">{sidekickPeer}</File>
    <ReplBench columns={160} rows={36} waitTimeout="20s" sidekick-agent="node ./permission-sidekick.cjs" entryPermissionFixture={true} plugins={[checkout + "/examples/repl-bench/lib/audit-permission.ts"]}>
      <ReplBench.Type text="Say hello first." />
      <ReplBench.Key key="Enter" />
      <ReplBench.WaitForText text="Earlier exchange complete." />
      <Repl.Focus.Draft />
      <ReplBench.Key key="Enter" />
      <ReplBench.Type text={'<AgentProvider name="audit-permission-fixture" defaultAgent="fixture"><Session name="audit"><Prompt text="audit-A" /></Session></AgentProvider>'} />
      <ReplBench.WaitForText text="</AgentProvider>" />
      <ReplBench.Key key="Tab" />
      <ReplBench.Key key="Tab" />
      <ReplBench.WaitForText text=">Submit" />
      <ReplBench.Key key="Enter" />
      <ReplBench.WaitForText text="Deny once" as="deny" />
      <File path="permission-peer.log" as="held" />
      <AssertEquals actual={held} expected="" />
      <File path="sidekick-prompts.jsonl" as="before" />
      <AssertEquals actual={before.includes("Permission decision request")} expected={false} />
      <ReplBench.Click at={deny} />
      <ReplBench.WaitForText text="decided by you" />
      <ReplBench.WaitForText text="audit A complete" />
      <File path="permission-peer.log" as="delivered" />
      <AssertEquals actual={delivered.trim().split("\n").map(line => JSON.parse(line))} expected={[{turn:"audit-A",optionId:"deny-A"}]} />
      <File path="sidekick-prompts.jsonl" as="done" />
      <AssertEquals actual={done.includes("Permission decision request")} expected={false} />
    </ReplBench>
  </TempDir>
</Test>

<Test name="Follow finds the live Submit after reopening at an earlier history position" timeout="120s">
  <Cwd as="checkout" />
  <File path="examples/repl-bench/fixtures/permission-sidekick.cjs" as="sidekickPeer" />
  <TempDir>
    <File path="permission-sidekick.cjs">{sidekickPeer}</File>
    <ReplBench columns={160} rows={36} waitTimeout="10s" sidekick-agent="node ./permission-sidekick.cjs" expectExit={true} as="closed">
      <Repl.Focus.Draft />
      <ReplBench.Key key="Enter" />
      <ReplBench.Type text="Earlier entry." />
      <ReplBench.WaitForText text="Earlier entry." />
      <ReplBench.WaitForText text="Submit" as="submit" />
      <ReplBench.Click at={submit} />
      <ReplBench.WaitForText text="1 ✓" />
      <ReplBench.WaitForText text="History" as="history" />
      <ReplBench.Click at={history} />
      <ReplBench.WaitForText text="Positions" row={history.row} as="rail" />
      <ReplBench.Click at={rail} />
      <ReplBench.WaitForText text="[Positions]" as="positions" />
      <ReplBench.Click at={positions} />
      <ReplBench.WaitForText text="1 · Entry 1 admitted" as="earlier" />
      <ReplBench.Click at={earlier} />
      <ReplBench.WaitForText text="[live]" />
      <ReplBench.WaitForText text="[exit]" as="exit" />
      <ReplBench.Click at={exit} />
    </ReplBench>
    <AssertStringIncludes actual={closed.location} expected="at=" />
    <ReplBench resume={closed.resume} sidekick-agent="node ./permission-sidekick.cjs" entryPermissionFixture={true} plugins={[checkout + "/examples/repl-bench/lib/audit-permission.ts"]} waitTimeout="10s">
      <ReplBench.WaitForText text="[close]" as="close" />
      <ReplBench.Click at={close} />
      <ReplBench.WaitForText text="[close]" present={false} />
      <ReplBench.WaitForText text="[live]" as="live" />
      <ReplBench.Click at={live} />
      <ReplBench.WaitForText text="[live]" present={false} />
      <Repl.Focus.Message />
      <ReplBench.Type text="Run the audit round." />
      <ReplBench.Key key="Enter" />
      <ReplBench.WaitForText text="Sidekick is deciding" />
      <Let as="choice" value={JSON.stringify({optionId:"deny-A"})} />
      <File path="release-1">{choice}</File>
      <ReplBench.WaitForText text="decided by Sidekick" />
      <File path="sidekick-prompts.jsonl" as="calls" />
      <AssertEquals actual={calls.split("\n").filter(line => line.includes("Permission decision request")).length} expected={1} />
      <File path="permission-peer.log" as="selected" />
      <AssertEquals actual={selected.trim().split("\n").map(line => JSON.parse(line))} expected={[{turn:"audit-A",optionId:"deny-A"}]} />
    </ReplBench>
  </TempDir>
</Test>
