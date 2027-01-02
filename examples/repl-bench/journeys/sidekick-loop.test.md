<Cwd as="checkout" />
<ReplBench.PeerRun as="peerRun" />

<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"The Loop button opens the default, and the first save chooses its file, at " + size.join("x")} timeout="90s">
    <TempDir>
      <XMD.Repl columns={size[0]} rows={size[1]} scenario={checkout + "/examples/repl-bench/fixtures/observed-follow.md"} waitTimeout="15s" expectExit={true} as="closed">
        <Repl.Focus.Message />
        <Terminal.WaitForText text="Send sidekick a message" />
        <Terminal.WaitForText text="↻" as="button" />
        <Terminal.WaitForText text="✎" present={false} />
        <Terminal.Screenshot name={"loop-default-" + size[0]} />
        <Terminal.Click at={button} />
        <Terminal.WaitForText text="Sidekick loop  Default" />
        <Terminal.WaitForText text="Copy link" present={false} />
        <Terminal.WaitForText text="Restore default" present={false} />
        <Terminal.Screenshot name={"loop-editor-default-" + size[0]} />

        <Terminal.Type text="Checked by the loop. " />
        <Terminal.WaitForText text="Sidekick loop  Default  Edited" />
        <Terminal.Screenshot name={"loop-editor-edited-" + size[0]} />
        <Terminal.WaitForText text="Save" as="save" />
        <Terminal.Click at={save} />
        <Terminal.WaitForText text="Save the loop as" />
        <Terminal.WaitForText text="sidekick-loop.md" />
        <Terminal.Screenshot name={"loop-save-as-" + size[0]} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Sidekick loop  Customized" />
        <Terminal.WaitForText text="Edited" present={false} />
        <Terminal.WaitForText text="Starts after" present={false} />
        <Terminal.WaitForText text="Restore default" />
        <Terminal.Screenshot name={"loop-editor-customized-" + size[0]} />
        <Terminal.WaitForText text="Close" as="close" />
        <Terminal.Click at={close} />
        <Terminal.WaitForText text="Restore default" present={false} />
        <Repl.Focus.Message />
        <Terminal.WaitForText text="✎" />
        <Terminal.Screenshot name={"loop-customized-" + size[0]} />
        <Terminal.Key key="Ctrl+C" />
      </XMD.Repl>
      <AssertEquals actual={closed.exitCode} expected={0} />
      <File path="sidekick-loop.md" as="first" />
      <AssertEquals actual={first.startsWith("Checked by the loop. <Loop>")} expected={true} />

      {/* A later launch names the file, and a later save goes back to it */}
      <XMD.Repl columns={size[0]} rows={size[1]} resume={closed.resume} sidekick-loop="./sidekick-loop.md" waitTimeout="15s" expectExit={true} as="again">
        <Repl.Focus.Message />
        <Terminal.WaitForText text="✎" as="button" />
        <Terminal.Click at={button} />
        <Terminal.WaitForText text="Checked by the loop." />
        <Terminal.WaitForText text="Restore default" as="restore" />
        <Terminal.Click at={restore} />
        <Terminal.WaitForText text="Checked by the loop." present={false} />
        <Terminal.WaitForText text="Undo" as="undo" />
        <Terminal.Click at={undo} />
        <Terminal.WaitForText text="Checked by the loop." />
        <Terminal.WaitForText text="Edited" present={false} />
        <Terminal.Type text="Twice. " />
        <Terminal.WaitForText text="Edited" />
        <Terminal.WaitForText text="Save" as="save" />
        <Terminal.Click at={save} />
        <Terminal.WaitForText text="Edited" present={false} />
        <Terminal.WaitForText text="Save the loop as" present={false} />
        <Repl.Focus.Message />
        <Terminal.Key key="Ctrl+C" />
      </XMD.Repl>
      <AssertEquals actual={again.exitCode} expected={0} />
      <File path="sidekick-loop.md" as="second" />
      <AssertEquals actual={second.includes("Twice. ")} expected={true} />
    </TempDir>
  </Test>
</Each>

<Test name="A file replaced during a Round waits for it, and one that cannot run changes nothing" timeout="120s">
  <TempDir>
    {/* Each revision holds a service, whose log says when it started and stopped */}
    <Let as="held" select="code">
      ~~~~xmd
      ```bash daemon exec
      trap 'printf "down A\n" >> service.log; exit 0' TERM INT
      printf "up A\n" >> service.log
      while :; do sleep 0.02; done
      ```

      <Loop>
        <Sidekick.NextMessage as="input" />
        <Loop>
          <Prompt as="code">{input}</Prompt>
          <Sidekick.Evaluate code={code} as="result" />
          <Let as="input" value={result.ok ? result.value : result.error.message} />
          <If condition={input === null}><Break /></If>
        </Loop>
      </Loop>
      ~~~~
    </Let>
    <Let as="next" value={held.replaceAll(" A\\n", " B\\n")} />
    <Let as="broken" value={held + "\n\n<Nowhere />\n"} />
    <File path="loops/held.md">{held}</File>
    <XMD.Repl columns={160} rows={36} sidekick-agent={peerRun + " " + JSON.stringify(checkout + "/examples/repl-bench/fixtures/loop-sidekick.cjs")} sidekick-loop="./loops/held.md" waitTimeout="15s">
      <Terminal.WaitForText text="✎ Loop" as="button" />
      <Repl.Focus.Message />
      <Terminal.Type text="Start the held checkout round." />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Queue gate held" />
      <Terminal.Click at={button} />
      <Terminal.WaitForText text="Sidekick loop  Customized" />

      <File path="loops/next.md">{next}</File>
      ```bash exec
      mv loops/next.md loops/held.md
      ```
      <Terminal.WaitForText text="Saved. Starts after this message." />
      <File path="service.log" as="during" />
      <AssertEquals actual={during.trim()} expected="up A" />
      <Terminal.Screenshot name="loop-replaced-waiting" />

      <File path="queue-release">release</File>
      <Terminal.WaitForText text="[S] Checked." />
      <Terminal.WaitForText text="Starts after" present={false} />
      <Loop max={200}>
        <File path="service.log" as="after" />
        <If condition={after.trim() === "up A\ndown A\nup B"}><Break /></If>
        <Sleep duration="50ms" />
      </Loop>
      <AssertEquals actual={after.trim()} expected={"up A\ndown A\nup B"} />

      <File path="loops/held.md">{broken}</File>
      <Terminal.WaitForText text="× Changed on disk, but not used. Line" />
      <Terminal.Screenshot name="loop-changed-not-used" />
      <Repl.Focus.Message />
      <Terminal.Type text="Still there?" />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="[S] Checked." count={2} />
      <File path="service.log" as="kept" />
      <AssertEquals actual={kept.trim()} expected={"up A\ndown A\nup B"} msg="A program that cannot run stops nothing" />
    </XMD.Repl>
  </TempDir>
</Test>

<Each in={[[160,36],[72,20]]} let="size">
  <Test name={"A loop whose setup fails keeps the message until Retry, at " + size.join("x")} timeout="90s">
    <TempDir>
      <Let as="gated" select="code">
        ~~~~xmd
        ```bash exec
        printf "tried\n" >> setup.log
        ```

        ```bash exec
        test -f database || { echo "no database" >&2; exit 3; }
        ```

        <Loop>
          <Sidekick.NextMessage as="input" />
          <Prompt as="code">{input}</Prompt>
          <Sidekick.Evaluate code={code} as="result" />
        </Loop>
        ~~~~
      </Let>
      <File path="gated.md">{gated}</File>
      <XMD.Repl columns={size[0]} rows={size[1]} sidekick-agent={peerRun + " " + JSON.stringify(checkout + "/examples/repl-bench/fixtures/loop-sidekick.cjs")} sidekick-loop="./gated.md" waitTimeout="15s">
        <Repl.Focus.Message />
        <Terminal.Type text="Start the held checkout round." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="× Loop stopped" />
        <Terminal.WaitForText text="Line 5:" />
        <Terminal.WaitForText text="[U] Start the held checkout round." />
        <Terminal.WaitForText text="Retry" as="retry" />
        <Terminal.WaitForText text="Open loop" row={retry.row} as="open" />
        <Terminal.Screenshot name={"loop-stopped-" + size[0]} />
        <Terminal.Click at={open} />
        <Terminal.WaitForText text="× Loop stopped. Line 5:" />
        <Terminal.Screenshot name={"loop-stopped-editor-" + size[0]} />
        <Terminal.WaitForText text="Close" as="close" />
        <Terminal.Click at={close} />
        <Repl.Focus.Message />

        <File path="setup.log" as="once" />
        <AssertEquals actual={once.trim()} expected="tried" />
        <File path="database">ready</File>
        <File path="queue-release">release</File>
        <Terminal.WaitForText text="Retry" as="retry" />
        <Terminal.Click at={retry} />
        <Terminal.WaitForText text="Round 1 · ✓ completed" />
        <Terminal.WaitForText text="Loop stopped" present={false} />
        <File path="setup.log" as="twice" />
        <AssertEquals actual={twice.trim()} expected={"tried\ntried"} />
      </XMD.Repl>
    </TempDir>
  </Test>
</Each>

<Test name="A save that cannot run leaves the loop in use, and Restore default repairs it" timeout="120s">
  <TempDir>
    <Let as="mine" select="code">
      ~~~~xmd
      Mine.

      <Loop>
        <Sidekick.NextMessage as="input" />
        <Prompt as="code">{input}</Prompt>
        <Sidekick.Evaluate code={code} as="result" />
      </Loop>
      ~~~~
    </Let>
    <File path="mine.md">{mine}</File>
    <XMD.Repl columns={160} rows={36} scenario={checkout + "/examples/repl-bench/fixtures/observed-follow.md"} sidekick-loop="./mine.md" waitTimeout="15s">
      <Terminal.WaitForText text="✎ Loop" as="button" />
      <Terminal.Click at={button} />
      <Terminal.WaitForText text="Sidekick loop  Customized" />
      <Terminal.Type text="<Nowhere /> " />
      <Terminal.WaitForText text="Edited" />
      <Terminal.WaitForText text="Save" as="save" />
      <Terminal.Click at={save} />
      <Terminal.WaitForText text="× Saved, but not used. Line 1:" />
      <Terminal.WaitForText text="✎ Loop" />
      <Terminal.Screenshot name="loop-saved-not-used" />

      <Terminal.WaitForText text="Restore default" as="restore" />
      <Terminal.Click at={restore} />
      <Terminal.WaitForText text="Nowhere" present={false} />
      <Terminal.WaitForText text="Save" as="last" />
      <Terminal.Click at={last} />
      <Terminal.WaitForText text="Sidekick loop  Default" />
      <Terminal.WaitForText text="Edited" present={false} />
      <Terminal.WaitForText text="✎" present={false} />
      <Terminal.Screenshot name="loop-restored" />
    </XMD.Repl>
  </TempDir>
</Test>

<Test name="Reopening an interrupted message with another loop starts that loop and sends nothing again" timeout="120s">
  <TempDir>
    <Let as="loop" select="code">
      ~~~~xmd
      ```bash exec
      printf "first\n" >> setup.log
      ```

      <Loop>
        <Sidekick.NextMessage as="input" />
        <Prompt as="code">{input}</Prompt>
        <Sidekick.Evaluate code={code} as="result" />
      </Loop>
      ~~~~
    </Let>
    <Let as="another" value={loop.replace("first", "second")} />
    <File path="loop.md">{loop}</File>
    <XMD.Repl columns={160} rows={36} sidekick-agent={peerRun + " " + JSON.stringify(checkout + "/examples/repl-bench/fixtures/loop-sidekick.cjs")} sidekick-loop="./loop.md" waitTimeout="15s" expectExit={true} as="closed">
      <Repl.Focus.Message />
      <Terminal.Type text="Start the held checkout round." />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Queue gate held" />
      <Repl.Focus.Message />
      <Terminal.Key key="Ctrl+C" />
    </XMD.Repl>
    <File path="queue-release">release</File>
    <File path="loop.md">{another}</File>
    <XMD.Repl columns={160} rows={36} resume={closed.resume} sidekick-agent={peerRun + " " + JSON.stringify(checkout + "/examples/repl-bench/fixtures/loop-sidekick.cjs")} sidekick-loop="./loop.md" waitTimeout="15s" expectExit={true} as="reopened">
      <Repl.Focus.Message />
      <Terminal.WaitForText text="Start the held checkout round." />
      <File path="setup.log" as="opened" />
      <AssertEquals actual={opened.trim()} expected="first" msg="Reopening runs nothing of the loop" />
      <Terminal.Type text="Carry on." />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="[S] Checked." />
      <File path="setup.log" as="continued" />
      <AssertEquals actual={continued.trim()} expected={"first\nsecond"} />
      <Terminal.WaitForText text="Round 2" present={false} />
      <Terminal.Screenshot name="loop-reopened" />
      <Repl.Focus.Message />
      <Terminal.Key key="Ctrl+C" />
    </XMD.Repl>
    <AssertEquals actual={reopened.exitCode} expected={0} />
    <File path="sidekick-prompts.jsonl" as="prompts" />
    <Let as="sent" value={prompts.trim().split("\n").map(line => JSON.parse(line).prompt.trim())} />
    <AssertEquals actual={sent.length} expected={2} msg="The interrupted message is not sent again" />
    <AssertEquals actual={sent[1].endsWith("Carry on.")} expected={true} />
  </TempDir>
</Test>

<Test name="A message that Exit finds while the loop sets up waits in the queue after a reopen, and is sent once" timeout="120s">
  <TempDir>
    <Let as="loop" select="code">
      ~~~~xmd
      ```bash exec
      printf "tried\n" >> setup.log
      while ! test -f ready; do sleep 0.05; done
      ```

      <Loop>
        <Sidekick.NextMessage as="input" />
        <Prompt as="code">{input}</Prompt>
        <Sidekick.Evaluate code={code} as="result" />
      </Loop>
      ~~~~
    </Let>
    <File path="loop.md">{loop}</File>
    <XMD.Repl columns={160} rows={36} sidekick-agent={peerRun + " " + JSON.stringify(checkout + "/examples/repl-bench/fixtures/loop-sidekick.cjs")} sidekick-loop="./loop.md" waitTimeout="15s" expectExit={true} as="closed">
      <Repl.Focus.Message />
      <Terminal.Type text="Keep this one." />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Stop Sidekick" />
      <Repl.Focus.Message />
      <Terminal.Key key="Ctrl+C" />
    </XMD.Repl>
    <AssertEquals actual={closed.exitCode} expected={0} />
    <File path="ready">ready</File>
    <XMD.Repl columns={160} rows={36} resume={closed.resume} sidekick-agent={peerRun + " " + JSON.stringify(checkout + "/examples/repl-bench/fixtures/loop-sidekick.cjs")} sidekick-loop="./loop.md" waitTimeout="15s" expectExit={true} as="reopened">
      <Terminal.WaitForText text="[U] Keep this one." count={1} />
      <Terminal.WaitForText text="Start Sidekick" as="start" />
      <Terminal.Screenshot name="loop-exit-kept" />
      <Terminal.Click at={start} />
      <Terminal.WaitForText text="[S] Checked." />
      <Terminal.WaitForText text="Start Sidekick" present={false} />
      <Terminal.WaitForText text="[U] Keep this one." count={1} />
      <Repl.Focus.Message />
      <Terminal.Key key="Ctrl+C" />
    </XMD.Repl>
    <AssertEquals actual={reopened.exitCode} expected={0} />
    <File path="sidekick-prompts.jsonl" as="prompts" />
    <AssertEquals actual={prompts.trim().split("\n").length} expected={1} msg="The message is sent once" />
  </TempDir>
</Test>
