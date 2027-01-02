<Cwd as="checkout" />

<Each in={[{columns:160,rows:36,shown:5,step:1,text:3,divider:true},{columns:120,rows:30,shown:2,step:2,text:3,divider:true},{columns:72,rows:20,shown:1,step:1,text:1,divider:false}]} let="size">
  <Test name={"The queue stands under the divider, and one blank row separates it from the controls, at " + size.columns + "x" + size.rows} timeout="90s">
    <Let as="name" value={size.columns + "x" + size.rows} />
    <Let as="parcels" value={[1,2,3,4,5,6]} />
    <XMD.Repl columns={size.columns} rows={size.rows} sidekick-agent={checkout + "/examples/repl-bench/fixtures/gate-question.md"} waitTimeout="15s">
      <Repl.Focus.Message />
      <Repl.Sidekick.ReadComposer as="empty" />
      <AssertEquals actual={empty.rows.length} expected={size.text} msg="Text rows of an empty message box" />
      <Terminal.Type text="Plan the gates." />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Answer Sidekick" />
      <Repl.Focus.Message />
      <Terminal.Screenshot name={"question-" + name} />
      <Each in={parcels} let="parcel">
        <Terminal.Type text={"Queued parcel " + parcel + "."} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Send sidekick a message" />
      </Each>

      {/* Every row from the divider to the box, in order */}
      <Terminal.WaitForText text={"↓ " + (6 - size.shown) + " more"} as="cue" />
      <Repl.Sidekick.ReadComposer as="box" />
      <AssertEquals actual={[box.bottom,box.rows.length]} expected={[size.rows - 3,size.text]} />
      <Let as="controls" value={box.top - 2} />
      <AssertEquals actual={cue.row} expected={controls - 2} />
      <Let as="top" value={cue.row - size.shown} />
      <Let as="answer" value={size.divider ? top - 2 : controls} />
      <Terminal.WaitForText text="────────────────" row={top - 2} endOfLine={true} />
      <Terminal.WaitForText text="Queue" row={top - 1} bold={true} />
      <Each in={parcels.slice(0,size.shown)} let="parcel">
        <Terminal.WaitForText text={"[U] Queued parcel " + parcel + "."} row={top + parcel - 1} as="message" />
        <Terminal.WaitForText text="X" row={message.row} />
      </Each>
      <Terminal.WaitForText text={"Queued parcel " + (size.shown + 1)} present={false} />
      <Terminal.WaitForText text={" ".repeat(50)} at={{row:cue.row + 1,column:cue.column}} />
      <Terminal.WaitForText text={size.divider ? "Answer Sidekick" : "↻   Answer Sidekick "} row={answer} />
      <Terminal.WaitForText text="Enqueue   Stop Sidekick" row={controls} endOfLine={true} />
      <Terminal.WaitForText text={size.divider ? "Gate log 45." : "? Sidekick asks"} />
      <Terminal.Screenshot name={"queue-" + name} />

      <Terminal.Type text="   " />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="× A Sidekick dispatch" row={top - 3} />
      <Terminal.WaitForText text="────────────────" row={top - 2} endOfLine={true} />
      <Terminal.WaitForText text="Queue" row={top - 1} bold={true} />
      <Terminal.WaitForText text="Enqueue   Stop Sidekick" row={controls} endOfLine={true} />
      <Terminal.Screenshot name={"refused-queued-" + name} />
      <Terminal.Key key="Ctrl+C" />
      <Terminal.WaitForText text="× A Sidekick" present={false} />

      {/* The wheel reaches every message, and the count follows it */}
      <Terminal.Scroll at={{row:top,column:cue.column + 4}} delta={1} />
      <Terminal.WaitForText text={size.shown === 5 ? "↑ 1 more" : size.shown === 2 ? "↑ 2 ↓ 2 more" : "↑ 1 ↓ 4 more"} at={cue} />
      <Terminal.WaitForText text={"Queued parcel " + (1 + size.step) + "."} row={top} />
      <Terminal.WaitForText text={"Queued parcel " + (size.shown + size.step) + "."} row={top + size.shown - 1} />
      <Terminal.Screenshot name={"queue-middle-" + name} />

      {/* The keyboard walks up from the box, through the controls, to the first message */}
      <Terminal.Type text="kept" />
      <Each in={size.divider ? ["Stop Sidekick","Enqueue","↻","xmd-test-","Answer Sidekick"] : ["Stop Sidekick","Enqueue","Answer Sidekick","↻","xmd-test-"]} let="control">
        <Terminal.Key key="Alt+ArrowUp" />
        <Terminal.WaitForText text={control} row={control === "Answer Sidekick" ? answer : controls} focused={true} />
      </Each>
      <Terminal.Scroll at={{row:top,column:cue.column + 4}} delta={6} />
      <Terminal.WaitForText text={"↑ " + (6 - size.shown) + " more"} at={cue} />
      <Each in={[6,5,4,3,2,1]} let="parcel">
        <Terminal.Key key="Alt+ArrowUp" />
        <Terminal.WaitForText text={"Queued parcel " + parcel + "."} as="reached" />
        <Terminal.WaitForText text="X" row={reached.row} focused={true} />
      </Each>
      <Terminal.WaitForText text={"↓ " + (6 - size.shown) + " more"} at={cue} />
      <Terminal.Screenshot name={"queue-first-" + name} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Queued parcel 1." present={false} />
      <Terminal.WaitForText text="Queued parcel 2." row={size.shown === 5 ? top + 1 : top} />
      <Terminal.Region name="sidekick-composer">
        <Terminal.WaitForText text="kept" />
      </Terminal.Region>
      {/* Removing the sixth message also removes the overflow count at 160 columns. */}
      <Terminal.WaitForText text="Answer Sidekick" row={size.shown === 5 ? answer + 1 : answer} as="open" />

      {/* The question can still be answered with the queue there, and the draft stays */}
      <Terminal.Click at={open} />
      <Terminal.WaitForText text="○ east" focused={true} />
      <Terminal.WaitForText text="○ west" as="west" />
      <Terminal.Click at={west} />
      <Terminal.WaitForText text="◉ west" at={west} />
      <Terminal.WaitForText text="Submit to Sidekick" as="submit" />
      <Terminal.Click at={submit} />
      <Terminal.WaitForText text="Gate noted." />
      <Terminal.WaitForText text="Answer Sidekick" present={false} />
      <Terminal.Region name="sidekick-composer">
        <Terminal.WaitForText text="kept" />
      </Terminal.Region>
      <Terminal.Screenshot name={"answered-" + name} />
    </XMD.Repl>
  </Test>
</Each>

<Test name="A long model name gives way to the other controls on their one row" timeout="90s">
  <ReplBench.PeerRun as="peerRun" />
  <File path="packages/cli/tests/fixtures/sidekick-config-peer.cjs" as="peer" />
  <Let as="model" value="Balanced reasoning for parcel routes, manifests and every depot in the northern region" />
  <Let as="holding" value={'      if (JSON.stringify(params.prompt).includes("Hold the parcel.")) {\n        held = reply;\n        break;\n      }\n      if (JSON.stringify(params.prompt).includes("Ask about the depot.")) {\n        setTimeout(() => {\n        send({ method: "session/update", params: { sessionId: params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "<Elicit as=\\"depot\\"><Form.Select1 name=\\"depot\\" label=\\"depot\\" required><Form.Item label=\\"north\\" value=\\"north\\" /><Form.Item label=\\"south\\" value=\\"south\\" /></Form.Select1>Which depot opens first?</Elicit>" } } } });\n        reply({ stopReason: "end_turn" });\n        }, 3000);\n        break;\n      }\n'} />
  <Let as="agent" value={peer.replaceAll("fixture-balanced", "balanced-reasoning-for-parcel-routes-and-northern-depots-20261223").replace('name: "Balanced"', "name: " + JSON.stringify(model)).replace("let mode;", "let mode;\nlet held;").replace("  if (id === undefined) {", '  if (method === "session/cancel") {\n    held?.({ stopReason: "cancelled" });\n  }\n  if (id === undefined) {').replace('    case "session/prompt":\n', '    case "session/prompt":\n' + holding)} />
  <TempDir>
    <File path="peer.cjs">{agent}</File>
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={160} rows={36} sidekick-agent={peerRun + " ./peer.cjs"} waitTimeout="15s">
        <Terminal.WaitForText text="peer.cjs" as="opener" />
        <Terminal.Click at={opener} />
        <Terminal.WaitForText text="Balanced reasoning" as="balanced" />
        <Terminal.Click at={balanced} />
        <Terminal.WaitForText text="Apply" as="apply" />
        <Terminal.Click at={apply} />
        <Terminal.WaitForText text="Balanced reasoning" row={opener.row} />
        <Terminal.WaitForText text="Refresh" present={false} />

        <Each in={[[160,36],[120,30],[72,20]]} let="size">
          <Terminal.Resize columns={size[0]} rows={size[1]} />
          <Repl.Focus.Message />
          <Repl.Sidekick.ReadComposer as="box" />
          <Terminal.WaitForText text=" Balanced reas" row={box.top - 2} />
          <Terminal.WaitForText text="…" row={box.top - 2} />
          <Terminal.WaitForText text="  Send" row={box.top - 2} endOfLine={true} />
          <Terminal.WaitForText text="─────" row={box.top - 3} />
          <Terminal.Screenshot name={"model-idle-" + size.join("x")} />
        </Each>

        <Terminal.Type text="Hold the parcel." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Stop Sidekick" />
        <Terminal.Type text="Weigh the next parcel." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="[U] Weigh the next parcel." />
        <Each in={[[72,20],[120,30],[160,36]]} let="size">
          <Terminal.Resize columns={size[0]} rows={size[1]} />
          <Repl.Focus.Message />
          <Repl.Sidekick.ReadComposer as="box" />
          {/* Opening the settings during a turn reads no names, and the button then has the model's ID */}
          <Terminal.WaitForText text="alanced" row={box.top - 2} as="settings" />
          <Terminal.WaitForText text="Enqueue   Stop Sidekick" row={box.top - 2} endOfLine={true} />
          <Terminal.WaitForText text="[U] Weigh the next parcel." row={box.top - 4} />
          <Terminal.Screenshot name={"model-working-" + size.join("x")} />
          {/* Settings show the provider name and ID in separate columns */}
          <Terminal.WaitForText text="…" row={box.top - 2} />
          <Terminal.Click at={settings} />
          <Terminal.WaitForText text="Agent" focused={true} />
          <Terminal.WaitForText text="balanced-reasoning-" />
          <Terminal.Key key="Escape" />
          <Terminal.WaitForText text="Refresh" present={false} />
        </Each>
        <Terminal.WaitForText text="Stop Sidekick" as="stop" />
        <Terminal.Click at={stop} />
        <Each in={[[160,36],[120,30],[72,20]]} let="size">
          <Terminal.Resize columns={size[0]} rows={size[1]} />
          <Repl.Focus.Message />
          <Repl.Sidekick.ReadComposer as="box" />
          <Terminal.WaitForText text="alanced" row={box.top - 2} />
          <Terminal.WaitForText text="  Send   Start Sidekick" row={box.top - 2} endOfLine={true} />
          <Terminal.WaitForText text="Held · Sidekick stopped" />
          <Terminal.WaitForText text="the Sidekick was stopped" present={false} />
          <Terminal.WaitForText text="Sidekick" row={2} />
          <Terminal.Screenshot name={"model-held-" + size.join("x")} />
        </Each>
        <Terminal.WaitForText text="Start Sidekick" as="resume" />
        {/* Let the external peer finish closing its cancelled session before reusing it. */}
        <Sleep duration="1s" />
        <Terminal.Click at={resume} />
        <Terminal.WaitForText text="Start Sidekick" present={false} />
        <Terminal.WaitForText text="Fixture confirmed." />
        <Terminal.WaitForText text="Stop Sidekick" present={false} />
        <Repl.Focus.Message />

        {/* The name leaves room for a question before there is one, so nothing on the row moves when it arrives */}
        <Terminal.Type text="Ask about the depot." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Stop Sidekick" />
        <Terminal.WaitForText text="Answer Sidekick" present={false} />
        <Terminal.WaitForText text="↻" as="loop" />
        <Terminal.WaitForText text="…" row={loop.row} as="shortened" />
        <Terminal.Screenshot name="model-before-question-72x20" />
        <Terminal.WaitForText text="↻   Answer Sidekick " at={loop} as="asked" />
        <Terminal.WaitForText text="…" at={shortened} />
        <Terminal.WaitForText text="Enqueue   Stop Sidekick" row={loop.row} endOfLine={true} />
        <Terminal.Screenshot name="model-question-72x20" />
        <Terminal.Resize columns={120} rows={30} />
        <Repl.Focus.Message />
        <Repl.Sidekick.ReadComposer as="separate" />
        <Terminal.WaitForText text="↻" row={separate.top - 2} />
        <Terminal.WaitForText text="Answer Sidekick" row={separate.top - 3} />
        <Terminal.WaitForText text="Enqueue   Stop Sidekick" row={separate.top - 2} endOfLine={true} />
        <Terminal.Screenshot name="model-question-120x30" />
        <Terminal.Resize columns={72} rows={20} />
        <Repl.Focus.Message />
        <Terminal.Click at={{row:loop.row,column:loop.column + 5}} />
        <Terminal.WaitForText text="○ north" focused={true} />
        <Terminal.Type text=" " />
        <Terminal.Key key="Tab" />
        <Terminal.WaitForText text="Submit" focused={true} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Answer Sidekick" present={false} />
        <Terminal.WaitForText text="Stop Sidekick" present={false} />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>
