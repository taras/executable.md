<Each in={[[160,36],[120,30],[72,20]]} let="size">
  <Test name={"The running row times the Round, and what it is doing from ten seconds on, at " + size.join("x")} timeout="90s">
    <TempDir>
      <Let as="status" value={size[1] - (size[0] === 72 ? 4 : 5)} />
      <Let as="asking" value={size[0] === 120 ? "Waiting for you" : "Waiting for your answer"} />
      <XMD.Repl columns={size[0]} rows={size[1]} waitTimeout="20s">
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={'\x60\x60\x60sh exec\nwhile [ ! -f loaded ]; do sleep 0.05; done\n\x60\x60\x60\n\n<Elicit schema={{type:"object",properties:{decision:{type:"string",enum:["go"]}},required:["decision"],additionalProperties:false}} as="answer">Send the van?</Elicit>\n\nDecision: {answer.decision}'} />
        <Terminal.WaitForText text="Submit" as="submit" />
        <Terminal.Click at={submit} />
        <Terminal.WaitForText text="● Round 1  Shell" row={status} as="title" />
        <Terminal.WaitForText text="5s" row={status} />
        <Terminal.WaitForText text="Shell ·" row={status} present={false} />
        <Terminal.Screenshot name={"command-under-ten-" + size.join("x")} />
        <Terminal.WaitForText text="● Round 1  Shell · 10s" at={title} />
        <Terminal.Screenshot name={"command-" + size.join("x")} />

        <Terminal.WaitForText text="Pause" as="pause" />
        <Terminal.Click at={pause} />
        <Terminal.WaitForText text="‖ Round 1  Pausing…" at={title} />
        <File path="loaded">yes</File>
        <Terminal.WaitForText text="‖ Round 1  Paused  " at={title} />
        <Terminal.WaitForText text="‖ Round 1  Paused · 10s" at={title} />
        <Terminal.Screenshot name={"paused-" + size.join("x")} />

        <Terminal.WaitForText text="Resume" as="resume" />
        <Terminal.Click at={resume} />
        <Terminal.WaitForText text={"? Round 1  " + asking + "  "} at={title} />
        <Terminal.Screenshot name={"waiting-under-ten-" + size.join("x")} />
        <If condition={size[0] === 120}>
          <Terminal.WaitForText text="30s" row={status} />
          <Terminal.WaitForText text={asking + " ·"} row={status} present={false} />
        </If>
        <If condition={size[0] !== 120}>
          <Terminal.WaitForText text={"? Round 1  " + asking + " · 10s"} at={title} />
        </If>
        <Terminal.Screenshot name={"waiting-" + size.join("x")} />

        <Terminal.WaitForText text="Answer" row={size[1] - 1} as="answer" />
        <Terminal.Click at={answer} />
        <Terminal.WaitForText text="○ go" focused={true} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="◉ go" />
        <Terminal.WaitForText text="Submit to Round 1" as="send" />
        <Terminal.Click at={send} />
        <Terminal.WaitForText text="1 ✓" row={size[1] - 1} />
        <Terminal.WaitForText text="Round 1  " row={status} present={false} />
      </XMD.Repl>
    </TempDir>
  </Test>
</Each>
