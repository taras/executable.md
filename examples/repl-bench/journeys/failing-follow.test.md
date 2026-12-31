<Cwd as="checkout" />
<Test name="A failed automatic turn marks Sidekick once and keeps its reason in chat" timeout="90s">
  <TempDir>
    <XMD.Repl columns={72} rows={20} sidekick-agent={checkout + "/examples/repl-bench/fixtures/failing-follow.md"} waitTimeout="12s" expectExit={true} as="closed">
      <Terminal.WaitForText text="Parcel review ready." />
      <Repl.Focus.Message />
      <Terminal.Type text="Check the parcel." />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="[R] Round 1 · ● running" />
      <Terminal.WaitForText text="Rounds" row={0} as="tab" />
      <Terminal.Click at={tab} />
      <Terminal.WaitForText text="Rounds" bold={true} />
      <Terminal.WaitForText text="Parcel gate held" />
      <File path="release-parcel">release</File>
      <Terminal.WaitForText text="1 ✓" />
      {/* Out of sight behind Rounds: a red mark after Sidekick, nothing over the Round */}
      <Terminal.WaitForText text="Sidekick ×" row={0} />
      <Terminal.WaitForText text="× Sidekick reply failed" present={false} />
      <Terminal.WaitForText text="Click X or press Esc" present={false} />
      <Terminal.Resize columns={74} rows={20} />
      <Terminal.WaitForText text="Sidekick ×" row={0} />
      <Terminal.Resize columns={72} rows={20} />
      <Terminal.WaitForText text="Rounds" bold={true} />
      <Terminal.Screenshot name="hidden-follow-failure" />
      {/* Opening the marked view shows the failure under its Round and spends the mark */}
      <Terminal.WaitForText text="Sidekick ×" row={0} as="marked" />
      <Terminal.Click at={marked} />
      <Terminal.WaitForText text="↳ × Sidekick reply failed" count={1} />
      <Terminal.WaitForText text="Sidekick ×" present={false} />
      <Repl.Focus.Message />
      <Terminal.Resize columns={160} rows={36} />
      <Terminal.WaitForText text="Transcript" row={2} />
      <Terminal.WaitForText text="component MissingParcelFeedback" />
      <Terminal.WaitForText text="[R] Round 1 · ✓ completed" as="origin" />
      <Terminal.WaitForText text="↳ Started by Sidekick" at={{row:origin.row+1,column:origin.column+4}} />
      <Terminal.WaitForText text="Feedback receipt unknown." at={{row:origin.row+2,column:origin.column+4}} />
      <Terminal.WaitForText text="↳ × Sidekick reply failed" at={{row:origin.row+3,column:origin.column+4}} />
      <Terminal.WaitForText text="Sidekick ×" present={false} />
      <Terminal.Screenshot name="revealed-follow-origin" />
      <Terminal.Key key="Ctrl+C" />
    </XMD.Repl>
    <XMD.Repl columns={160} rows={36} resume={closed.resume}>
      <Repl.Focus.Message />
      <Terminal.WaitForText text="[R] Round 1 · ✓ completed" as="saved" />
      <Terminal.WaitForText text="↳ Started by Sidekick" at={{row:saved.row+1,column:saved.column+4}} />
      <Terminal.WaitForText text="Feedback receipt unknown." at={{row:saved.row+2,column:saved.column+4}} />
      <Terminal.WaitForText text="component MissingParcelFeedback" />
      {/* Reopened: the recorded failure in place, with no mark */}
      <Terminal.WaitForText text="↳ × Sidekick reply failed" at={{row:saved.row+3,column:saved.column+4}} />
      <Terminal.WaitForText text="Sidekick ×" present={false} />
      <Terminal.Screenshot name="reopened-follow-origin" />
    </XMD.Repl>
    ```sh exec
    cd "{checkout}/examples/repl-bench/fixtures"
    deno run --allow-all --node-modules-dir=manual --cached-only --frozen --config "{checkout}/deno.json" save-parcel-decision.ts "{closed.resume.home}" "{closed.location}"
    ```

    <XMD.Repl columns={72} rows={20} resume={closed.resume} waitTimeout="8s">
      <Each in={[[72,20],[160,36],[120,30]]} let="size">
        <Terminal.Resize columns={size[0]} rows={size[1]} />
        <Terminal.WaitForText text="1 ✓" row={size[1] - 1} />
        <Repl.Focus.Message />
        <Terminal.WaitForText text="Clean ownership" />
        <Terminal.WaitForText text="Start new chat" />
        <Terminal.WaitForText text="[S] Saved instruction:" as="marker" />
        <Terminal.WaitForText text="Confirm the parcel inventory." at={{row:marker.row+1,column:marker.column+4}} />
        <Terminal.WaitForText text="A saved recovery decision" as="cue" />
        <Terminal.Screenshot name={"saved-decision-"+size[0]} />
        <AssertEquals actual={cue.column} expected={marker.column+4} />
        <If condition={size[0] === 120}>
          <Terminal.WaitForText text="confirmation." at={{row:cue.row+1,column:marker.column+4}} />
        </If>
        {/* Filled buttons side by side after a blank row, their fill from the text's column */}
        <Terminal.WaitForText text="Use saved instruction" as="use" />
        <AssertEquals actual={use.column} expected={marker.column+5} />
        <Terminal.WaitForText text="Clean ownership" as="refusal" />
        <AssertEquals actual={refusal.column} expected={marker.column+4} />
        <Terminal.WaitForText text="Start new chat" as="start" />
        <AssertEquals actual={start.row} expected={use.row} />
        <AssertEquals actual={start.column} expected={use.column+24} />
      </Each>
      <Repl.Focus.Message />
      <Each in={["Send","∞","xmd-test-","Start new chat","Use saved instruction"]} let="focused">
        <Terminal.Key key="Alt+ArrowUp" />
        <Terminal.WaitForText text={focused} focused={true} />
      </Each>
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Confirm the parcel inventory." count={2} />
      <Terminal.WaitForText text="A saved recovery decision" count={1} />
    </XMD.Repl>
    <XMD.Repl columns={72} rows={20} resume={closed.resume}>
      <Repl.Focus.Message />
      <Terminal.WaitForText text="Clean ownership" />
      <Terminal.WaitForText text="Start new chat" />
      <Terminal.WaitForText text="Use saved instruction" as="use" />
      <Terminal.Click at={use} />
      <Terminal.Region name="sidekick-composer">
        <Terminal.WaitForText text="Confirm the parcel inventory." />
      </Terminal.Region>
      <Terminal.WaitForText text="A saved recovery decision" count={1} />
    </XMD.Repl>
    <XMD.Repl columns={72} rows={20} resume={closed.resume}>
      <Repl.Focus.Message />
      <Terminal.Type text="Keep the parcel draft." />
      <Terminal.WaitForText text="Start new chat" as="start" />
      <Terminal.Click at={start} />
      <Terminal.WaitForText text="requires its original Markdown TestAgent" />
      <Terminal.WaitForText text="A saved recovery decision" count={1} />
      <Terminal.Region name="sidekick-composer">
        <Terminal.WaitForText text="Keep the parcel draft." />
      </Terminal.Region>
    </XMD.Repl>
  </TempDir>
</Test>
