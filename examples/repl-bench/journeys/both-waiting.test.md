<Cwd as="checkout" />

<Each in={[[160,36,93,27],[120,30,67,21]]} let="size">
  <Test name={"A Round and the Sidekick wait side by side, and each is opened and answered by itself, at " + size.slice(0,2).join("x")} timeout="90s">
    <Let as="answer" value={{row:size[1]-1,column:size[0]-8}} />
    <Let as="sidekick" value={{row:size[3],column:size[2]}} />
    <XMD.Repl columns={size[0]} rows={size[1]} sidekick-agent={checkout + "/examples/repl-bench/fixtures/gate-question.md"} waitTimeout="15s">
      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.Type text={'<Elicit as="answer"><Form.Select1 name="decision" label="decision" required><Form.Item label="go" value="go" /><Form.Item label="wait" value="wait" /></Form.Select1>Load the van?</Elicit>\n\nDecision: {answer.decision}'} />
      <Terminal.WaitForText text="Decision: " />
      <Terminal.WaitForText text="Submit" as="submit" />
      <Terminal.Click at={submit} />
      <Terminal.WaitForText text="Answer" at={answer} endOfLine={true} />
      <Repl.Focus.Message />
      <Terminal.Type text="Plan the gates." />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Submit to Sidekick" />
      <Terminal.WaitForText text="Answer Sidekick" at={sidekick} />
      <Terminal.WaitForText text="Answer" at={answer} endOfLine={true} />
      <Terminal.WaitForText text="Submit to Round" present={false} />
      <Terminal.Type text="kept-message" />
      <Terminal.WaitForText text="kept-message" />
      <Terminal.WaitForText text="Gate log 45." />
      <Terminal.WaitForText text="? Sidekick asks" as="heading" />
      <Terminal.WaitForText text="○ east" as="east" />
      <Terminal.Screenshot name={"both-waiting-" + size.slice(0,2).join("x")} />

      {/* Jump to latest is in the divider, and no row moves */}
      <Terminal.Scroll at={east} delta={-80} />
      <Terminal.WaitForText text="── Jump to latest ↓ ──" row={sidekick.row} endOfLine={true} />
      <Terminal.WaitForText text="Answer Sidekick" at={sidekick} />
      <Terminal.WaitForText text="Gate log 01." />
      <Terminal.WaitForText text="Submit to Sidekick" present={false} />
      <Terminal.Screenshot name={"both-waiting-scrolled-" + size.slice(0,2).join("x")} />

      {/* Answer Sidekick brings its form back and puts the keys there. The Round's question stays closed */}
      <Terminal.Click at={sidekick} />
      <Terminal.WaitForText text="○ east" at={east} focused={true} />
      <Terminal.WaitForText text="Submit to Sidekick" />
      <Terminal.WaitForText text="Which gate opens first?" />
      <Terminal.WaitForText text="Answer Sidekick" present={false} />
      <Terminal.WaitForText text="Answer" at={answer} endOfLine={true} />
      <Terminal.WaitForText text="Submit to Round" present={false} />
      <Terminal.Type text=" " />
      <Terminal.WaitForText text="◉ east" at={east} focused={true} />
      <Terminal.Screenshot name={"sidekick-open-" + size.slice(0,2).join("x")} />

      {/* The Round's opens beside it and takes the keys. The Sidekick's stays on the screen as it was */}
      <Terminal.Click at={answer} />
      <Terminal.WaitForText text="○ go" focused={true} as="go" />
      <Terminal.WaitForText text="Answer" at={answer} present={false} />
      <Terminal.WaitForText text="Answer Sidekick" at={sidekick} />
      <Terminal.WaitForText text="◉ east" at={east} />
      <Terminal.Type text=" " />
      <Terminal.WaitForText text="◉ go" at={go} focused={true} />
      <Terminal.Key key="ArrowDown" />
      <Terminal.WaitForText text="○ wait" focused={true} />
      <Terminal.WaitForText text="◉ east" at={east} />
      <Terminal.Screenshot name={"both-open-" + size.slice(0,2).join("x")} />

      {/* The Sidekick's takes them back, and the Round's is left as it was */}
      <Terminal.Click at={sidekick} />
      <Terminal.WaitForText text="◉ east" at={east} focused={true} />
      <Terminal.WaitForText text="Answer Sidekick" present={false} />
      <Terminal.WaitForText text="◉ go" at={go} />
      <Terminal.Key key="ArrowDown" />
      <Terminal.WaitForText text="○ west" focused={true} />
      <Terminal.Type text=" " />
      <Terminal.WaitForText text="◉ west" focused={true} />
      <Terminal.WaitForText text="◉ go" at={go} />
      <Terminal.Screenshot name={"both-open-sidekick-" + size.slice(0,2).join("x")} />

      {/* Escape closes only the one with the keys, whichever it is */}
      <Terminal.Key key="Escape" />
      <Terminal.WaitForText text="Submit to Sidekick" present={false} />
      <Terminal.WaitForText text="Answer Sidekick" at={sidekick} focused={true} />
      <Terminal.WaitForText text="? Sidekick asks" />
      <Terminal.WaitForText text="◉ go" at={go} />
      <Terminal.WaitForText text="Answer" at={answer} present={false} />
      <Terminal.Click at={sidekick} />
      <Terminal.WaitForText text="◉ west" focused={true} />
      <Terminal.Click at={go} />
      <Terminal.WaitForText text="◉ go" at={go} focused={true} />
      <Terminal.WaitForText text="Answer Sidekick" at={sidekick} />
      <Terminal.Key key="Escape" />
      <Terminal.WaitForText text="Submit to Round" present={false} />
      <Terminal.WaitForText text="Answer" at={answer} endOfLine={true} focused={true} />
      <Terminal.WaitForText text="Submit to Sidekick" />
      <Terminal.WaitForText text="◉ west" />

      {/* Close does what Escape does */}
      <Terminal.WaitForText text="Submit to Sidekick" as="send" />
      <Terminal.WaitForText text="Close" at={{row:send.row,column:send.column - 8}} as="close" />
      <Terminal.Click at={close} />
      <Terminal.WaitForText text="Submit to Sidekick" present={false} />
      <Terminal.WaitForText text="? Sidekick asks" />
      <Terminal.WaitForText text="Answer Sidekick" at={sidekick} />
      <Terminal.WaitForText text="Answer" at={answer} endOfLine={true} />
      <Terminal.Screenshot name={"both-closed-" + size.slice(0,2).join("x")} />

      {/* Each by keyboard. Both still hold what was typed */}
      <Repl.Focus.History />
      <Terminal.Key key="Tab" />
      <Terminal.WaitForText text="Answer" at={answer} focused={true} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="◉ go" focused={true} />
      <Terminal.WaitForText text="Answer" at={answer} present={false} />
      <Terminal.WaitForText text="Answer Sidekick" at={sidekick} />
      <Terminal.Key key="Escape" />
      <Terminal.WaitForText text="Answer" at={answer} endOfLine={true} />
      <Repl.Focus.Message />
      <Each in={size[0] === 72 ? ["Stop Sidekick","Enqueue"] : ["Stop Sidekick","Enqueue","∞","xmd-test-"]} let="control">
        <Terminal.Key key="Alt+ArrowUp" />
        <Terminal.WaitForText text={control} focused={true} />
      </Each>
      <Terminal.Key key="Alt+ArrowUp" />
      <Terminal.WaitForText text="Answer Sidekick" at={sidekick} focused={true} />
      <Terminal.Screenshot name={"sidekick-focused-" + size.slice(0,2).join("x")} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="◉ west" focused={true} />
      <Terminal.WaitForText text="Answer" at={answer} endOfLine={true} />

      {/* Answering the Round leaves the Sidekick waiting with its input */}
      <Terminal.Click at={answer} />
      <Terminal.WaitForText text="◉ go" focused={true} />
      <Terminal.Key key="Tab" />
      <Terminal.WaitForText text="Submit" focused={true} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="1 ✓" row={answer.row} />
      <Terminal.WaitForText text="Submit to Round" present={false} />
      <Terminal.WaitForText text="Answer" at={answer} present={false} />
      <Terminal.WaitForText text="Answer Sidekick" at={sidekick} />
      <Terminal.WaitForText text="◉ west" />
      <Terminal.WaitForText text="Submit to Sidekick" />
      <Terminal.Screenshot name={"sidekick-still-waiting-" + size.slice(0,2).join("x")} />
      <Terminal.Click at={sidekick} />
      <Terminal.WaitForText text="◉ west" focused={true} />
      <Terminal.Key key="Tab" />
      <Terminal.WaitForText text="Submit to Sidekick" focused={true} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="✓ You answered Sidekick" as="answered" />
      <Terminal.WaitForText text="Which gate opens first?" at={{row:answered.row + 1,column:answered.column}} />
      <Terminal.WaitForText text="gate west" at={{row:answered.row + 2,column:answered.column}} />
      <Terminal.WaitForText text="Gate noted." />
      <Terminal.WaitForText text="Submit to " present={false} />
      <Terminal.WaitForText text="Answer Sidekick" present={false} />
      <Terminal.WaitForText text="kept-message" />
      <Terminal.Screenshot name={"both-answered-" + size.slice(0,2).join("x")} />
    </XMD.Repl>
  </Test>
</Each>

<Each in={[[160,36,93,27],[72,20,28,14]]} let="size">
  <Test name={"Answering or stopping the Sidekick leaves the Round waiting with its input, at " + size.slice(0,2).join("x")} timeout="90s">
    <Let as="answer" value={{row:size[1]-1,column:size[0]-8}} />
    <Let as="sidekick" value={{row:size[3],column:size[2]}} />
    <XMD.Repl columns={size[0]} rows={size[1]} sidekick-agent={checkout + "/examples/repl-bench/fixtures/gate-question.md"} waitTimeout="15s">
      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.Type text={'<Elicit as="answer"><Form.Select1 name="decision" label="decision" required><Form.Item label="go" value="go" /><Form.Item label="wait" value="wait" /></Form.Select1>Load the van?</Elicit>\n\nDecision: {answer.decision}'} />
      <Terminal.WaitForText text="Decision: " />
      <Terminal.WaitForText text="Submit" as="submit" />
      <Terminal.Click at={submit} />
      <Terminal.WaitForText text="Answer" at={answer} endOfLine={true} />
      <Repl.Focus.Message />
      <Terminal.Type text="Plan the gates." />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Submit to Sidekick" />
      <Terminal.WaitForText text="Answer Sidekick" at={sidekick} />
      <Terminal.WaitForText text="Answer" at={answer} endOfLine={true} />

      {/* The Round holds an unfinished answer while the Sidekick is answered */}
      <Terminal.Click at={answer} />
      <Terminal.WaitForText text="○ go" focused={true} />
      <Terminal.Type text=" " />
      <Terminal.WaitForText text="◉ go" focused={true} />
      <Terminal.WaitForText text="Answer" at={answer} present={false} />
      <Terminal.Screenshot name={"round-first-" + size.slice(0,2).join("x")} />
      <Terminal.Key key="Escape" />
      <Terminal.WaitForText text="Submit to Round" present={false} />
      <Terminal.WaitForText text="Answer" at={answer} endOfLine={true} />
      <Repl.Focus.Message />
      <Terminal.WaitForText text="Answer Sidekick" at={sidekick} />
      <Each in={size[0] === 72 ? ["Stop Sidekick","Enqueue"] : ["Stop Sidekick","Enqueue","∞","xmd-test-"]} let="control">
        <Terminal.Key key="Alt+ArrowUp" />
        <Terminal.WaitForText text={control} focused={true} />
      </Each>
      <Terminal.Key key="Alt+ArrowUp" />
      <Terminal.WaitForText text="Answer Sidekick" at={sidekick} focused={true} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Submit to Sidekick" />
      <Terminal.WaitForText text="○ east" focused={true} />
      <Terminal.Key key="ArrowDown" />
      <Terminal.Type text=" " />
      <Terminal.WaitForText text="◉ west" focused={true} />
      <Terminal.Key key="Tab" />
      <Terminal.WaitForText text="Submit to Sidekick" focused={true} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Gate noted." />
      <Terminal.WaitForText text="gate west" />
      <Terminal.WaitForText text="Submit to " present={false} />
      <Terminal.WaitForText text="Answer Sidekick" present={false} />
      <Terminal.WaitForText text="Answer" at={answer} endOfLine={true} />
      <Terminal.Screenshot name={"round-still-waiting-" + size.slice(0,2).join("x")} />

      {/* A second Sidekick question starts empty, and stopping it answers neither */}
      <Repl.Focus.Message />
      <Terminal.Type text="Plan them again." />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Answer Sidekick" at={sidekick} />
      <Terminal.WaitForText text="Submit to Sidekick" />
      <Terminal.WaitForText text="◉" present={false} />
      <Terminal.Click at={sidekick} />
      <Terminal.WaitForText text="○ east" focused={true} />
      <Terminal.Type text=" " />
      <Terminal.WaitForText text="◉ east" focused={true} />
      <Terminal.WaitForText text="Stop Sidekick" as="stop" />
      <Terminal.Click at={stop} />
      <Terminal.WaitForText text="Submit to " present={false} />
      <Terminal.WaitForText text="Answer Sidekick" present={false} />
      <Terminal.WaitForText text="gate east" present={false} />
      <Terminal.WaitForText text="Answer" at={answer} endOfLine={true} />
      <Terminal.Screenshot name={"sidekick-stopped-" + size.slice(0,2).join("x")} />
      <Terminal.Click at={answer} />
      <Terminal.WaitForText text="◉ go" focused={true} />
      <Terminal.Key key="Tab" />
      <Terminal.WaitForText text="Submit" focused={true} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="1 ✓" row={answer.row} />
      <Terminal.WaitForText text="Answer" at={answer} present={false} />
    </XMD.Repl>
  </Test>
</Each>

<Each in={[[120,30,67,21],[72,20,28,14]]} let="size">
  <Test name={"Stopping the Round leaves the Sidekick waiting with its input, at " + size.slice(0,2).join("x")} timeout="90s">
    <Let as="answer" value={{row:size[1]-1,column:size[0]-8}} />
    <Let as="sidekick" value={{row:size[3],column:size[2]}} />
    <XMD.Repl columns={size[0]} rows={size[1]} sidekick-agent={checkout + "/examples/repl-bench/fixtures/gate-question.md"} waitTimeout="15s">
      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.Type text={'<Elicit as="answer"><Form.Select1 name="decision" label="decision" required><Form.Item label="go" value="go" /><Form.Item label="wait" value="wait" /></Form.Select1>Load the van?</Elicit>\n\nDecision: {answer.decision}'} />
      <Terminal.WaitForText text="Decision: " />
      <Terminal.WaitForText text="Submit" as="submit" />
      <Terminal.Click at={submit} />
      <Terminal.WaitForText text="Answer" at={answer} endOfLine={true} />
      <Repl.Focus.Message />
      <Terminal.Type text="Plan the gates." />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Submit to Sidekick" />
      <Terminal.WaitForText text="Answer Sidekick" at={sidekick} />
      <Terminal.WaitForText text="Answer" at={answer} endOfLine={true} />

      <Terminal.Click at={sidekick} />
      <Terminal.WaitForText text="○ east" focused={true} />
      <Terminal.Key key="ArrowDown" />
      <Terminal.Type text=" " />
      <Terminal.WaitForText text="◉ west" focused={true} />
      <Terminal.Key key="Escape" />
      <Terminal.WaitForText text="Submit to " present={false} />
      <Terminal.WaitForText text="Answer" at={answer} endOfLine={true} />
      <Terminal.WaitForText text="Answer Sidekick" at={sidekick} />
      <Repl.Focus.Draft />
      <Terminal.WaitForText text="Pause   Stop" row={size[1] - 3} as="actions" />
      <Terminal.Click at={{row:actions.row,column:actions.column+9}} />
      <Terminal.WaitForText text="Answer" at={answer} present={false} />
      <Terminal.WaitForText text="Submit to " present={false} />
      <Repl.Focus.Message />
      <Terminal.WaitForText text="Answer Sidekick" at={sidekick} />
      <Terminal.WaitForText text="? Sidekick asks" />
      <Terminal.Screenshot name={"round-stopped-" + size.slice(0,2).join("x")} />
      <Each in={size[0] === 72 ? ["Stop Sidekick","Enqueue"] : ["Stop Sidekick","Enqueue","∞","xmd-test-"]} let="control">
        <Terminal.Key key="Alt+ArrowUp" />
        <Terminal.WaitForText text={control} focused={true} />
      </Each>
      <Terminal.Key key="Alt+ArrowUp" />
      <Terminal.WaitForText text="Answer Sidekick" at={sidekick} focused={true} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="◉ west" focused={true} />
      <Terminal.Key key="Tab" />
      <Terminal.WaitForText text="Submit to Sidekick" focused={true} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Gate noted." />
      <Terminal.WaitForText text="gate west" />
      <Terminal.WaitForText text="Answer Sidekick" present={false} />
    </XMD.Repl>
  </Test>
</Each>

<Each in={[[160,36,93,27],[120,30,67,21],[72,20,28,14]]} let="size">
  <Test name={"Answer Sidekick stays reachable with a queue at " + size.slice(0,2).join("x")} timeout="90s">
    <Let as="sidekick" value={{row:size[3],column:size[2]}} />
    <XMD.Repl columns={size[0]} rows={size[1]} sidekick-agent={checkout + "/examples/repl-bench/fixtures/gate-question.md"} waitTimeout="15s">
      <Repl.Focus.Message />
      <Terminal.Type text="Plan the gates." />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Answer Sidekick" at={sidekick} />
      <Each in={[1,2,3,4,5,6,7,8,9,10,11,12]} let="count">
        <Terminal.Type text={"Queued parcel " + count + "."} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Send sidekick a message" />
      </Each>
      <Let as="shown" value={size[0] === 160 ? 5 : size[0] === 120 ? 2 : 1} />
      <Let as="controls" value={sidekick.row + (size[0] === 72 ? 0 : 1)} />
      <Let as="queuedAnswer" value={size[0] === 72 ? sidekick : {row:controls - 4 - shown,column:sidekick.column}} />
      <Terminal.WaitForText text={"↓ " + (12 - shown) + " more"} row={controls - 2} as="count" />
      <Terminal.WaitForText text="Queued parcel" row={count.row - 1} />
      <Terminal.WaitForText text="Answer Sidekick" at={queuedAnswer} />
      <Terminal.WaitForText text="Submit to Sidekick" />
      <Terminal.Screenshot name={"queued-" + size.slice(0,2).join("x")} />
      <Each in={size[0] === 72 ? ["Stop Sidekick","Enqueue"] : ["Stop Sidekick","Enqueue","∞","xmd-test-"]} let="control">
        <Terminal.Key key="Alt+ArrowUp" />
        <Terminal.WaitForText text={control} focused={true} />
      </Each>
      <Terminal.Key key="Alt+ArrowUp" />
      <Terminal.WaitForText text="Answer Sidekick" at={queuedAnswer} focused={true} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="○ east" focused={true} />
      <Terminal.WaitForText text="Submit to Sidekick" />
      <Terminal.WaitForText text="Answer Sidekick" present={false} />
      <Terminal.Key key="Escape" />
      <Terminal.WaitForText text="Submit to " present={false} />
      <Terminal.WaitForText text="Answer Sidekick" at={queuedAnswer} focused={true} />
      <Terminal.WaitForText text="Queued parcel" row={count.row - 1} />
    </XMD.Repl>
  </Test>
</Each>

<Test name="A hidden conversation marks its tab, and the tab shows the conversation without giving the question the keys" timeout="90s">
  <XMD.Repl columns={72} rows={20} sidekick-agent={checkout + "/examples/repl-bench/fixtures/gate-question.md"} waitTimeout="15s">
    <Let as="answer" value={{row:19,column:64}} />
    <Let as="sidekick" value={{row:14,column:28}} />
    <Terminal.WaitForText text="Sessions" at={{row:0,column:38}} />
    <Terminal.WaitForText text="Rounds" at={{row:0,column:50}} />
    <Terminal.WaitForText text="Sidekick" bold={true} at={{row:0,column:60}} endOfLine={true} />
    <Terminal.WaitForText text="Todo" at={{row:2,column:15}} />
    <Terminal.Screenshot name="mark-none-72x20" />
    <Repl.Focus.Draft />
    <Terminal.Key key="Enter" />
    <Terminal.Type text={'<Elicit as="answer"><Form.Select1 name="decision" label="decision" required><Form.Item label="go" value="go" /><Form.Item label="wait" value="wait" /></Form.Select1>Load the van?</Elicit>\n\nDecision: {answer.decision}'} />
    <Terminal.WaitForText text="Decision: " />
    <Terminal.WaitForText text="Submit" as="submit" />
    <Terminal.Click at={submit} />
    <Terminal.WaitForText text="Answer" at={answer} endOfLine={true} />
    <Repl.Focus.Message />
    <Terminal.Type text="Plan the gates." />
    <Terminal.Key key="Enter" />
    <Terminal.WaitForText text="Answer Sidekick" at={sidekick} />
    <Terminal.WaitForText text="Answer" at={answer} endOfLine={true} />
    <Terminal.WaitForText text="Submit to Sidekick" />
    <Terminal.WaitForText text="Sidekick" bold={true} at={{row:0,column:60}} endOfLine={true} />
    <Terminal.WaitForText text="?" row={0} present={false} />
    <Terminal.Screenshot name="both-waiting-72x20" />

    {/* From Rounds, by pointer on the mark itself */}
    <Terminal.Click at={{row:0,column:50}} />
    <Terminal.WaitForText text="Sessions" at={{row:0,column:38}} />
    <Terminal.WaitForText text="Rounds" bold={true} at={{row:0,column:50}} />
    <Terminal.WaitForText text="Sidekick ?" at={{row:0,column:60}} endOfLine={true} />
    <Terminal.WaitForText text="Answer Sidekick" present={false} />
    <Terminal.WaitForText text="Answer" at={answer} endOfLine={true} />
    <Terminal.WaitForText text="Submit to " present={false} />
    <Terminal.Screenshot name="mark-rounds-72x20" />
    <Terminal.Click at={{row:0,column:69}} />
    <Terminal.WaitForText text="Answer Sidekick" at={sidekick} />
    <Terminal.WaitForText text="?" row={0} present={false} />
    <Terminal.WaitForText text="Submit to Sidekick" />

    {/* From Sessions, by keyboard */}
    <Terminal.Click at={{row:0,column:38}} />
    <Terminal.WaitForText text="Sessions" bold={true} at={{row:0,column:38}} />
    <Terminal.WaitForText text="Rounds" at={{row:0,column:50}} />
    <Terminal.WaitForText text="Sidekick ?" at={{row:0,column:60}} endOfLine={true} />
    <Terminal.Screenshot name="mark-sessions-72x20" />
    <Repl.Focus.SurfaceBar />
    <Terminal.WaitForText text="Sessions" row={0} focused={true} />
    <Terminal.Key key="ArrowRight" />
    <Terminal.WaitForText text="Rounds" row={0} focused={true} />
    <Terminal.Key key="ArrowRight" />
    <Terminal.WaitForText text="Sidekick" row={0} focused={true} />
    <Terminal.Key key="Enter" />
    <Terminal.WaitForText text="Answer Sidekick" at={sidekick} />
    <Terminal.WaitForText text="Submit to Sidekick" />

    {/* The tab above the pane, with Todo and then Bindings in front, at every size */}
    <Each in={[[72,20,28,14],[120,30,67,21],[160,36,93,27]]} let="size">
      <Terminal.Resize columns={size[0]} rows={size[1]} />
      <Terminal.WaitForText text="Answer Sidekick" at={{row:size[3],column:size[2]}} />
      <Terminal.WaitForText text="Todo" row={2} as="todo" />
      <Terminal.Click at={todo} />
      <Terminal.WaitForText text="Sidekick ?" row={2} />
      <Terminal.WaitForText text="Todo" at={todo} />
      <Terminal.WaitForText text="Answer Sidekick" present={false} />
      <Terminal.WaitForText text="Submit to " present={false} />
      <Terminal.Screenshot name={"mark-todo-" + size.slice(0,2).join("x")} />
      <Terminal.WaitForText text="?" row={2} as="mark" />
      <Terminal.Click at={mark} />
      <Terminal.WaitForText text="Answer Sidekick" at={{row:size[3],column:size[2]}} />
      <Terminal.WaitForText text="?" row={2} present={false} />
      <Terminal.WaitForText text="Submit to Sidekick" />
    </Each>
    <Terminal.WaitForText text="Bindings" row={2} as="bindings" />
    <Terminal.Click at={bindings} />
    <Terminal.WaitForText text="Sidekick ?" row={2} />
    <Terminal.WaitForText text="Bindings" at={bindings} />
    <Terminal.WaitForText text="Answer Sidekick" present={false} />
    <Terminal.Screenshot name="mark-bindings-160x36" />

    {/* A Sidekick question left open when the screen narrows to Rounds waits there, and the Round's opens and closes without it */}
    <Terminal.WaitForText text="?" row={2} as="mark" />
    <Terminal.Click at={mark} />
    <Terminal.WaitForText text="Answer Sidekick" at={{row:27,column:93}} />
    <Terminal.Resize columns={72} rows={20} />
    <Terminal.WaitForText text="Rounds" at={{row:0,column:50}} as="rounds" />
    <Terminal.Click at={rounds} />
    <Terminal.WaitForText text="Sidekick ?" at={{row:0,column:60}} />
    <Terminal.Resize columns={160} rows={36} />
    <Terminal.WaitForText text="Answer Sidekick" at={{row:27,column:93}} as="wide" />
    <Terminal.Click at={wide} />
    <Terminal.WaitForText text="○ east" focused={true} />
    <Terminal.Type text=" " />
    <Terminal.WaitForText text="◉ east" focused={true} />
    <Terminal.Resize columns={72} rows={20} />
    <Terminal.WaitForText text="Sidekick ?" at={{row:0,column:60}} />
    <Terminal.WaitForText text="Submit to " present={false} />
    <Terminal.WaitForText text="Answer" at={answer} endOfLine={true} />
    <Terminal.Click at={answer} />
    <Terminal.WaitForText text="○ go" focused={true} />
    <Terminal.WaitForText text="Answer" row={19} present={false} />
    <Terminal.WaitForText text="Sidekick ?" at={{row:0,column:60}} />
    <Terminal.Screenshot name="round-open-mark-72x20" />
    <Terminal.Resize columns={160} rows={36} />
    <Terminal.WaitForText text="Submit to Round" />
    <Terminal.WaitForText text="◉ east" />
    <Terminal.WaitForText text="Answer Sidekick" at={wide} />
    <Terminal.WaitForText text="○ go" focused={true} />
    <Terminal.Screenshot name="both-open-widened-160x36" />
    <Terminal.Key key="Escape" />
    <Terminal.WaitForText text="Submit to Round" present={false} />
    <Terminal.WaitForText text="Answer Sidekick" at={wide} />
    <Terminal.WaitForText text="Submit to Sidekick" />
    <Terminal.WaitForText text="Answer" at={{row:35,column:152}} endOfLine={true} />
    <Terminal.Click at={wide} />
    <Terminal.WaitForText text="◉ east" focused={true} />
  </XMD.Repl>
</Test>
