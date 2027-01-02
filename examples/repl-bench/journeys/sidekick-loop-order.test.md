<Cwd as="checkout" />
<ReplBench.PeerRun as="peerRun" />

<Test name="A supplied copy of the default loop explores, corrects, returns a Round and stops as the default does" timeout="150s">
  <TempDir>
    <Each in={["default","supplied"]} let="kind">
      <Dir path={kind}>
        ```bash exec
        cp "{checkout}/packages/cli/src/documents/sidekick/loop.md" copy.md
        ```

        <XMD.Repl columns={160} rows={36} sidekick-agent={peerRun + " " + JSON.stringify(checkout + "/examples/repl-bench/fixtures/loop-sidekick.cjs")} sidekick-loop={kind === "supplied" ? "./copy.md" : undefined} waitTimeout="15s" expectExit={true} as="closed">
          <Terminal.WaitForText text="↻ Loop" />
          <Terminal.WaitForText text="✎" present={false} />

          <Repl.Focus.Message />
          <Terminal.Type text="Search the checkout." />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="↳ Searched files and history for" />
          <Terminal.WaitForText text="[S] Checked." count={1} />
          <Terminal.WaitForText text="Stop Sidekick" present={false} />

          <Terminal.Type text="Use a missing component." />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="[S] Checked." count={2} />
          <Terminal.WaitForText text="Stop Sidekick" present={false} />

          <Terminal.Type text="Start the held checkout round." />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Queue gate held" />
          <File path="queue-release">release</File>
          <Terminal.WaitForText text="Round 1 · ✓ completed" />
          <Terminal.WaitForText text="↳ Result sent to Sidekick" />
          <Terminal.WaitForText text="Stop Sidekick" present={false} />
          <Terminal.Screenshot name={"loop-order-" + kind} />

          <Repl.Focus.Message />
          <Terminal.Type text="Wait for me." />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Stop Sidekick" as="stop" />
          <Loop max={200}>
            <File path="sidekick-prompts.jsonl" as="asked" />
            <If condition={asked.includes("Wait for me.")}><Break /></If>
            <Sleep duration="50ms" />
          </Loop>
          <Terminal.Click at={stop} />
          <Terminal.WaitForText text="Stop Sidekick" present={false} />
          <Repl.Focus.Message />
          <Terminal.Type text="Carry on." />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Held · Sidekick stopped" />
          <Terminal.WaitForText text="[U] Carry on." />
          <File path="sidekick-prompts.jsonl" as="stopped" />
          <AssertEquals actual={stopped.includes("Carry on.")} expected={false} msg="A stopped Sidekick is sent nothing until Start" />
          <Terminal.WaitForText text="Start Sidekick" as="start" />
          <Terminal.Click at={start} />
          <Loop max={200}>
            <File path="sidekick-prompts.jsonl" as="after" />
            <If condition={after.includes("Carry on.")}><Break /></If>
            <Sleep duration="50ms" />
          </Loop>
          <Terminal.WaitForText text="Stop Sidekick" present={false} />
          <Terminal.WaitForText text="Round 2" present={false} />
          <Repl.Focus.Message />
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>
        <AssertEquals actual={closed.exitCode} expected={0} />

        <File path="sidekick-prompts.jsonl" as="prompts" />
        <Let as="sent" value={prompts.trim().split("\n").map(line => JSON.parse(line).prompt.trim())} />
        <AssertEquals actual={sent.length} expected={8} msg="Each response gets one turn, and Stop gets none" />
        <AssertEquals actual={[0,2,4,6,7].map(at => sent[at].split("The person says:\n\n").at(-1).split("\n")[0])} expected={["Search the checkout.","Use a missing component.","Start the held checkout round.","Wait for me.","Carry on."]} />
        <AssertStringIncludes actual={sent[1]} expected={'"matches"'} />
        <AssertStringIncludes actual={sent[3]} expected="MissingLoopStep" />
        <AssertStringIncludes actual={sent[5]} expected="Entry entry-1 completed." />
      </Dir>
    </Each>
  </TempDir>
</Test>

<Test name="A required step decides whether a Round's result goes back, and no finished step runs twice" timeout="150s">
  <TempDir>
    <Let as="gated" select="code">
      ~~~~xmd
      ```bash exec
      printf "setup\n" >> steps.log
      ```

      <Loop>
        <Sidekick.NextMessage as="input" />
        <Loop>
          <Prompt as="code">{input}</Prompt>
          <Sidekick.Evaluate code={code} as="result" />
          <Let as="input" value={result.ok ? result.value : result.error.message} />
          <If condition={input === null}><Break /></If>

          ```bash exec
          printf "check\n" >> steps.log
          test -f approved || { echo "not approved: a person must add the file named approved to this directory before the result of this Round can go back to Sidekick" >&2; exit 3; }
          ```
        </Loop>
      </Loop>
      ~~~~
    </Let>
    <File path="gated.md">{gated}</File>
    <File path="queue-release">release</File>
    <XMD.Repl columns={160} rows={36} sidekick-agent={peerRun + " " + JSON.stringify(checkout + "/examples/repl-bench/fixtures/loop-sidekick.cjs")} sidekick-loop="./gated.md" waitTimeout="15s" expectExit={true} as="closed">
      <Repl.Focus.Message />
      <Terminal.Type text="Start the held checkout round." />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Round 1 · ✓ completed" />
      <Terminal.WaitForText text="× Loop step failed" />
      <Terminal.WaitForText text="Line 13: Command failed (exit 3): not approved" />
      <Terminal.WaitForText text="back to Sidekick" />
      <Terminal.WaitForText text="Retry" present={false} />
      <Terminal.WaitForText text="Stop Sidekick" present={false} />
      <Terminal.WaitForText text="Result sent to Sidekick" present={false} />
      <Terminal.WaitForText text="✎ Loop" as="button" />
      <Terminal.Screenshot name="loop-step-failed" />
      <Terminal.Click at={button} />
      <Terminal.WaitForText text="Sidekick loop  Customized" />
      <Terminal.WaitForText text="Close" as="close" />
      <Terminal.Click at={close} />
      <File path="sidekick-prompts.jsonl" as="refused" />
      <AssertEquals actual={refused.trim().split("\n").length} expected={1} msg="The failed step keeps the result from Sidekick" />
      <Repl.Focus.Message />
      <Terminal.Key key="Ctrl+C" />
    </XMD.Repl>
    <AssertEquals actual={closed.exitCode} expected={0} />

    <File path="approved">yes</File>
    <XMD.Repl columns={160} rows={36} resume={closed.resume} sidekick-agent={peerRun + " " + JSON.stringify(checkout + "/examples/repl-bench/fixtures/loop-sidekick.cjs")} sidekick-loop="./gated.md" waitTimeout="15s" expectExit={true} as="reopened">
      <Repl.Focus.Message />
      <Terminal.WaitForText text="Round 1 · ✓ completed" />
      <Terminal.Type text="Start the held checkout round." />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Round 2 · ✓ completed" />
      <Terminal.WaitForText text="↳ Result sent to Sidekick" />
      <Terminal.WaitForText text="[S] Checked." />
      <Terminal.WaitForText text="Round 3" present={false} />
      <Terminal.Screenshot name="loop-step-passed" />
      <Repl.Focus.Message />
      <Terminal.Key key="Ctrl+C" />
    </XMD.Repl>
    <AssertEquals actual={reopened.exitCode} expected={0} />

    <File path="steps.log" as="steps" />
    <AssertEquals actual={steps.trim().split("\n")} expected={["setup","check","check"]} msg="Setup runs once, and the check once for each Round" />
    <File path="sidekick-prompts.jsonl" as="prompts" />
    <Let as="sent" value={prompts.trim().split("\n").map(line => JSON.parse(line).prompt)} />
    <AssertEquals actual={sent.length} expected={3} />
    <AssertStringIncludes actual={sent[2]} expected="Entry entry-2 completed." />

    <File path="home">{closed.resume.home}</File>
    ```bash exec
    find "$(cat home)" -name sidekick.jsonl -exec cat {} + > history.jsonl
    ```
    <File path="history.jsonl" as="history" />
    <Let as="records" value={history.trim().split("\n").map(line => JSON.parse(line))} />
    <Let as="runs" value={records.filter(one => one.kind === "loop-run")} />
    <AssertEquals actual={runs.map(one => one.source)} expected={[gated]} msg="Both sessions continue one run of the exact source" />
    <Let as="commands" value={records.filter(one => one.kind === "loop-event").map(one => JSON.parse(one.event)).filter(one => one.type === "yield" && one.description.type === "exec")} />
    <AssertEquals actual={commands.map(one => one.result.value.exitCode)} expected={[0,3,0]} msg="The history keeps each command and how it ended" />
  </TempDir>
</Test>
