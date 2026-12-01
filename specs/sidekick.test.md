## Composer sizing

<Test name="The Sidekick composer grows, scrolls and shrinks with its draft" timeout="90s">
  <Cwd as="checkout" />
  <XMD.Build checkout={checkout}>
    <XMD.Repl columns={160} rows={36}>
      <Terminal.Region name="sidekick-composer" focused={true}>
        <Terminal.WaitForText text="Send sidekick a message" />
      </Terminal.Region>
      <Terminal.Screenshot name="composer-empty" />
      <Repl.Sidekick.ReadComposer as="empty" />
      <AssertEquals actual={empty.rows.length} expected={3} msg="Empty editable rows inside the border" />
      <AssertEquals actual={empty.rows.map(row => row.trim())} expected={["Send sidekick a message", "", ""]} />
      <Terminal.WaitForText text="∞" row={empty.top - 2} as="loop" />
      <Terminal.WaitForText text="Send" row={loop.row} as="send" />
      <Terminal.WaitForText text="[exit]" as="exit" />

      <Each in={[1, 2, 3, 4, 5, 6, 7]} let="line">
        <If condition={line > 1}>
          <Terminal.Key key="Ctrl+J" />
        </If>
        <Terminal.Type text={"L" + line} />
        <Terminal.Region name="sidekick-composer">
          <Terminal.WaitForText text={"L" + line} />
        </Terminal.Region>
        <Repl.Sidekick.ReadComposer as="frame" />
        <Let as="height" value={Math.min(6, Math.max(3, line))} />
        <Let as="rows" value={Array.from({length: height}, (_, index) => index < line ? "L" + (Math.max(0, line - height) + index + 1) : "")} />
        <AssertEquals actual={{top: frame.top, bottom: frame.bottom, rows: frame.rows.map(row => row.trim())}} expected={{top: empty.bottom - height, bottom: empty.bottom, rows}} msg={"Displayed rows after typing line " + line} />
        <Terminal.WaitForText text="∞" at={{row: frame.top - 2, column: loop.column}} />
        <Terminal.WaitForText text="Send" at={{row: frame.top - 2, column: send.column}} />
        <Terminal.WaitForText text="[exit]" at={exit} />
        <If condition={line === 7}>
          <AssertEquals actual={frame.caret?.row} expected={frame.bottom - 1} msg="The caret is visible on line seven" />
          <Terminal.Screenshot name="composer-overflow" />
        </If>
      </Each>

      <Terminal.Type text="!" />
      <Terminal.Region name="sidekick-composer">
        <Terminal.WaitForText text="L7!" />
      </Terminal.Region>
      <Repl.Sidekick.ReadComposer as="continued" />
      <AssertEquals actual={continued.caret?.row} expected={empty.bottom - 1} />
      <Terminal.Key key="Backspace" />
      <Terminal.Region name="sidekick-composer">
        <Terminal.WaitForText text="L7!" present={false} />
      </Terminal.Region>

      <Each in={[7, 6, 5, 4, 3, 2]} let="line">
        <Terminal.Key key="Backspace" />
        <Terminal.Key key="Backspace" />
        <Terminal.Key key="Backspace" />
        <Terminal.Type text="!" />
        <Terminal.Region name="sidekick-composer">
          <Terminal.WaitForText text={"L" + (line - 1) + "!"} />
        </Terminal.Region>
        <Terminal.Key key="Backspace" />
        <Terminal.Region name="sidekick-composer">
          <Terminal.WaitForText text="!" present={false} />
        </Terminal.Region>
        <Repl.Sidekick.ReadComposer as="frame" />
        <Let as="height" value={Math.max(3, line - 1)} />
        <Let as="rows" value={Array.from({length: height}, (_, index) => index < line - 1 ? "L" + (index + 1) : "")} />
        <AssertEquals actual={{top: frame.top, bottom: frame.bottom, rows: frame.rows.map(row => row.trim())}} expected={{top: empty.bottom - height, bottom: empty.bottom, rows}} msg={"Displayed rows after deleting line " + line} />
        <Terminal.WaitForText text="∞" at={{row: frame.top - 2, column: loop.column}} />
        <Terminal.WaitForText text="Send" at={{row: frame.top - 2, column: send.column}} />
        <Terminal.WaitForText text="[exit]" at={exit} />
      </Each>

      <Terminal.Key key="Ctrl+C" />
      <Terminal.Region name="sidekick-composer">
        <Terminal.WaitForText text="Send sidekick a message" />
      </Terminal.Region>
      <Repl.Sidekick.ReadComposer as="cleared" />
      <AssertEquals actual={cleared} expected={empty} msg="Clearing restores the focused empty composer" />
      <Let as="draft" value={"x".repeat(179) + "!"} />
      <Let as="extension" value={"x".repeat(30) + "~"} />
      <Terminal.Type text={draft} />
      <Terminal.Region name="sidekick-composer">
        <Terminal.WaitForText text="!" />
      </Terminal.Region>
      <Repl.Sidekick.ReadComposer as="wrapped" />
      <AssertEquals actual={{top: wrapped.top, bottom: wrapped.bottom, rows: wrapped.rows.length, draft: wrapped.rows.map(row => row.trim()).join("")}} expected={{top: empty.top, bottom: empty.bottom, rows: 3, draft}} />

      <Terminal.Type text={extension} />
      <Terminal.Region name="sidekick-composer">
        <Terminal.WaitForText text="~" />
      </Terminal.Region>
      <Repl.Sidekick.ReadComposer as="grown" />
      <AssertEquals actual={{top: grown.top, bottom: grown.bottom, rows: grown.rows.length, draft: grown.rows.map(row => row.trim()).join("")}} expected={{top: empty.top - 1, bottom: empty.bottom, rows: 4, draft: draft + extension}} />
      <AssertEquals actual={grown.caret?.row} expected={grown.bottom - 1} />
      <Terminal.WaitForText text="∞" at={{row: loop.row - 1, column: loop.column}} />
      <Terminal.WaitForText text="Send" at={{row: send.row - 1, column: send.column}} />
      <Terminal.WaitForText text="[exit]" at={exit} />
      <Terminal.Screenshot name="composer-wrap-grown" />

      <Each in={Array.from(extension)} let="character">
        <Terminal.Key key="Backspace" />
      </Each>
      <Terminal.Region name="sidekick-composer">
        <Terminal.WaitForText text="! " />
      </Terminal.Region>
      <Repl.Sidekick.ReadComposer as="shrunk" />
      <AssertEquals actual={shrunk} expected={wrapped} msg="Deleting across the soft wrap restores the three-row frame" />
      <Terminal.WaitForText text="∞" at={loop} />
      <Terminal.WaitForText text="Send" at={send} />
      <Terminal.WaitForText text="[exit]" at={exit} />
      <Terminal.Screenshot name="composer-wrap-shrunk" />
    </XMD.Repl>
  </XMD.Build>
</Test>

## Running Round activity

<Test name="One Sidekick Round shows its agent's live activity and opens in Selected work" timeout="90s">
  <Cwd as="checkout" />
  <Let as="fixtures" value={checkout + "/examples/repl-bench/fixtures"} />
  <TempDir>
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={160} rows={36} plugins={[fixtures + "/running-round.ts"]} scenario={fixtures + "/running-round.md"}>
        <Terminal.Type text="Review checkout." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="[R] Round 1 · ● running" count={1} />
        <Terminal.WaitForText text="Round 1 · ● running" as="round" />
        <Terminal.WaitForText text="claude · coder ·" present={false} />
        <Terminal.WaitForText text="Waiting for agent update" present={false} />
        <Terminal.WaitForText text="○ waiting for Entry 1" row={round.row + 2} />
        <Terminal.Screenshot name="round-before-prompt" />

        <File path="start">release</File>
        <Terminal.WaitForText text="claude · coder · Waiting for agent update" at={{row: round.row + 1, column: round.column}} />
        <Terminal.WaitForText text="○ waiting for Entry 1" row={round.row + 3} />
        <Terminal.Screenshot name="round-waiting" />

        <File path="stream">release</File>
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="Inspecting the checkout." />
          <Terminal.WaitForText text="claude · coder · streaming" present={false} />
        </Terminal.Region>
        <Terminal.WaitForText text="claude · coder · streaming · " at={{row: round.row + 1, column: round.column}} />
        <Terminal.WaitForText text="claude · coder ·" count={1} />
        <Terminal.Screenshot name="round-streaming" />

        <File path="tool">release</File>
        <Terminal.WaitForText text="claude · coder · Reading cart.md. · 0s" at={{row: round.row + 1, column: round.column}} />
        <Terminal.WaitForText text="claude · coder ·" count={1} />
        <Terminal.WaitForText text="Round 1 · ● running" at={round} />
        <Terminal.Screenshot name="round-tool-update" />
        <Terminal.WaitForText text="Reading cart.md. · 2s" />
        <Terminal.Screenshot name="round-tool-elapsed" />

        <Terminal.Resize columns={72} rows={20} />
        <Repl.Focus.Message />
        <Terminal.WaitForText text="* Sidekick" row={1} />
        <Terminal.WaitForText text="Round 1 · ● running" as="link" />
        <Terminal.Screenshot name="round-narrow-conversation" />
        <Terminal.Click at={link} />
        <Terminal.WaitForText text="* Entries" row={1} />
        <Terminal.WaitForText text="› Entry 1" row={2} />
        <Terminal.WaitForText text='name="coder"' />
        <Terminal.Screenshot name="round-selected-by-pointer" />

        <Repl.Focus.RightReading />
        <Terminal.WaitForText text="* Sidekick" row={1} />
        <Terminal.Key key="Alt+ArrowDown" />
        <Terminal.Screenshot name="round-reading-focus" />
        <Terminal.WaitForText text="> [R] Round 1 · ● running" />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="* Entries" row={1} />
        <Terminal.WaitForText text="› Entry 1" row={2} />
        <Terminal.WaitForText text='name="coder"' />
        <Terminal.Screenshot name="round-selected-by-keyboard" />

        <File path="finish">release</File>
        <Terminal.WaitForText text="1 ✓" />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>

<Test name="One Sidekick Round keeps each overlapping Prompt's activity visible" timeout="90s">
  <Cwd as="checkout" />
  <Let as="fixtures" value={checkout + "/examples/repl-bench/fixtures"} />
  <TempDir>
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={160} rows={36} plugins={[fixtures + "/overlapping-prompts.ts"]} scenario={fixtures + "/overlapping-prompts.md"}>
        <Terminal.Type text="Review checkout." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Round 1 · ● running" as="round" />
        <File path="start">release</File>
        <Terminal.Region name="transcript">
          <Terminal.WaitForText text="Alpha one." />
        </Terminal.Region>
        <Terminal.WaitForText text="claude · first · streaming · 2s" at={{row: round.row + 1, column: round.column}} />

        <File path="start-second">release</File>
        <Terminal.WaitForText text="claude · second · Waiting for agent update · 1s" />
        <Terminal.WaitForText text="[R] Round 1 · ● running" count={1} />
        <Terminal.Screenshot name="overlapping-prompts" />
        <Terminal.WaitForText text="claude · first · streaming · " at={{row: round.row + 1, column: round.column}} />
        <Terminal.WaitForText text="claude · second · Waiting for agent update · " at={{row: round.row + 2, column: round.column}} />

        <File path="finish-first">release</File>
        <Terminal.WaitForText text="claude · first · Completed · " at={{row: round.row + 1, column: round.column}} />
        <Terminal.WaitForText text="claude · second · Waiting for agent update · " at={{row: round.row + 2, column: round.column}} />
        <Terminal.Screenshot name="overlapping-prompts-first-completed" />

        <File path="stream-second">release</File>
        <Terminal.WaitForText text="claude · second · streaming · " at={{row: round.row + 2, column: round.column}} />
        <File path="finish-second">release</File>
        <Terminal.WaitForText text="[S] Checkout review complete." count={2} />
        <Terminal.WaitForText text="Entry 1 · ✓ COMPLETED ›" as="settled" />
        <Terminal.WaitForText text="claude · first · Completed · " at={{row: settled.row + 1, column: settled.column}} />
        <Terminal.WaitForText text="claude · second · Completed · " at={{row: settled.row + 2, column: settled.column}} />
        <Terminal.Screenshot name="overlapping-prompts-settled" />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>

## Saved message draft

<Test name="Exit saves the Sidekick draft, and Clear or Send removes it before the next exit" timeout="120s">
  <Cwd as="checkout" />
  <File path="examples/repl-bench/fixtures/reopen-sidekick.cjs" as="peer" />
  <TempDir>
    <File path="agent.cjs">{peer}</File>
    <Let as="agent" value="node ./agent.cjs" />
    <XMD.Build checkout={checkout}>
      <Each in={[
        {action: "clear", clean: true},
        {action: "send", clean: true},
        {action: "clear", clean: false},
        {action: "send", clean: false}
      ]} let="branch">
        <Let as="checkpoint" value={branch.action + (branch.clean ? "-exit" : "-stop")} />
        <XMD.Repl columns={160} rows={36} sidekick-agent={agent} expectExit={true} as="closed">
          <Terminal.Type text="Check saved exchange." />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="[S] Saved reply confirmed." count={2} />
          <Terminal.Region name="sidekick-composer">
            <Terminal.WaitForText text="Send sidekick a message" />
          </Terminal.Region>
          <Repl.Focus.Message />
          <Terminal.Type text="  Local draft A &?=" />
          <Terminal.Key key="Ctrl+J" />
          <Terminal.Key key="Ctrl+J" />
          <Terminal.Type text="Local draft B #%+  " />
          <Terminal.Region name="sidekick-composer">
            <Terminal.WaitForText text="  Local draft A &?=" as="firstLine" />
            <Terminal.WaitForText text="Local draft B #%+  " row={firstLine.row + 2} />
          </Terminal.Region>
          <Terminal.WaitForText text="+ New Round" as="round" />
          <Terminal.Click at={round} />
          <Terminal.WaitForText text="> Round 1 · draft" />
          <Terminal.Type text={"Round draft &?="} />
          <Terminal.WaitForText text={"Round draft &?="} />
          <Terminal.Screenshot name={"exit-draft-saved-" + checkpoint} />
          <Terminal.WaitForText text="[exit]" row={35} as="exit" />
          <Terminal.Click at={exit} />
        </XMD.Repl>
        <AssertEquals actual={closed.exitCode} expected={0} />
        <AssertEquals actual={closed.location.split("?").slice(1)} expected={["draft=Round%20draft%20%26%3F%3D"]} />
        <XMD.Repl resume={closed.resume} sidekick-agent={agent} expectExit={branch.clean} as="afterRemoval">
          <Terminal.WaitForText text="SIDEKICK" row={1} />
          <Terminal.WaitForText text={"Round draft &?="} />
          <Terminal.WaitForText text={"session " + closed.location.split("/")[3]} row={0} />
          <Terminal.WaitForText text="[U] Check saved exchange." count={2} />
          <Terminal.WaitForText text="[S] Saved reply confirmed." count={2} />
          <Terminal.WaitForText text="[U]" count={2} />
          <Terminal.Region name="sidekick-composer">
            <Terminal.WaitForText text="  Local draft A &?=" as="firstLine" />
            <Terminal.WaitForText text="Local draft B #%+" row={firstLine.row + 2} as="lastLine" />
            <AssertEquals actual={firstLine.column} expected={lastLine.column} />
          </Terminal.Region>
          <Repl.Sidekick.ReadComposer as="restored" />
          <AssertEquals actual={restored.rows[1].trim()} expected="" />
          <Repl.Focus.Message />
          <Terminal.Key key="End" />
          <Terminal.Type text="!" />
          <Terminal.Region name="sidekick-composer">
            <Terminal.WaitForText text="Local draft B #%+  !" />
          </Terminal.Region>
          <Terminal.WaitForText text="[U]" count={2} />
          <Terminal.Screenshot name={"exit-draft-restored-" + checkpoint} />
          <Terminal.Key key="Backspace" />
          <If condition={branch.action === "clear"}>
            <Terminal.Key key="Ctrl+C" />
          </If>
          <If condition={branch.action === "send"}>
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="[S] Draft received." count={2} />
          </If>
          <Terminal.Region name="sidekick-composer">
            <Terminal.WaitForText text="Send sidekick a message" />
          </Terminal.Region>
          <If condition={branch.clean}>
            <Terminal.WaitForText text="[exit]" row={35} as="exit" />
            <Terminal.Click at={exit} />
          </If>
        </XMD.Repl>
        <If condition={branch.clean}>
          <AssertEquals actual={afterRemoval.exitCode} expected={0} />
          <AssertEquals actual={afterRemoval.location} expected={closed.location} />
        </If>
        <XMD.Repl resume={branch.clean ? afterRemoval.resume : closed.resume}>
          <Terminal.WaitForText text="SIDEKICK" row={1} />
          <Terminal.WaitForText text={"session " + closed.location.split("/")[3]} row={0} />
          <Repl.Sidekick.ReadComposer as="reopened" />
          <AssertEquals actual={reopened.rows.map(row => row.trim())} expected={["Send sidekick a message", "", ""]} msg={checkpoint} />
          <Terminal.WaitForText text="[U]" count={branch.action === "clear" ? 2 : 4} />
          <Terminal.WaitForText text="[S] Draft received." count={branch.action === "clear" ? 0 : 2} />
          <Terminal.Screenshot name={"exit-draft-removed-" + checkpoint} />
        </XMD.Repl>
      </Each>
    </XMD.Build>
  </TempDir>
</Test>

## Completed exchange on reopen

<Test name="Reopening a completed Sidekick exchange focuses the empty composer" timeout="80s">
  <Cwd as="checkout" />
  <File path="examples/repl-bench/fixtures/reopen-sidekick.cjs" as="peer" />
  <TempDir>
    <File path="agent.cjs">{peer}</File>
    <XMD.Build checkout={checkout}>
      <Each in={[
        {columns: 160, rows: 36, copies: 2, landing: "entries"},
        {columns: 72, rows: 20, copies: 1, landing: "entries?view=sidekick"}
      ]} let="viewport">
        <XMD.Repl columns={viewport.columns} rows={viewport.rows} sidekick-agent="node ./agent.cjs" expectExit={true} as="closed">
          <Terminal.Type text="Check saved exchange." />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="[S] Saved reply confirmed." count={viewport.copies} />
          <Terminal.Region name="sidekick-composer">
            <Terminal.WaitForText text="Send sidekick a message" />
          </Terminal.Region>
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>
        <AssertEquals actual={closed.exitCode} expected={0} />
        <AssertEquals actual={closed.location.split("/").at(-1)} expected={viewport.landing} />
        <XMD.Repl resume={closed.resume}>
          <Terminal.WaitForText text="[U] Check saved exchange." count={viewport.copies} />
          <Terminal.WaitForText text="[S] Saved reply confirmed." count={viewport.copies} />
          <Terminal.Region name="sidekick-composer">
            <Terminal.WaitForText text="Send sidekick a message" />
          </Terminal.Region>
          <Terminal.Screenshot name={"reopen-empty-composer-" + viewport.columns} />
          <Terminal.Region name="sidekick-composer" focused={true}>
            <Terminal.WaitForText text="Send sidekick a message" />
          </Terminal.Region>
          <Terminal.Type text="Back again" />
          <Terminal.Region name="sidekick-composer" focused={true}>
            <Terminal.WaitForText text="Back again" />
          </Terminal.Region>
          <Terminal.WaitForText text="[U] Check saved exchange." count={viewport.copies} />
          <Terminal.WaitForText text="[U]" count={viewport.copies} />
          <Terminal.WaitForText text="[S] Saved reply confirmed." count={viewport.copies} />
          <Terminal.Screenshot name={"reopen-unsent-draft-" + viewport.columns} />
        </XMD.Repl>
      </Each>
    </XMD.Build>
  </TempDir>
</Test>

## Reopen focus exceptions

<Test name="An interrupted request, saved draft or selected entry keeps its reopen focus" timeout="100s">
  <Cwd as="checkout" />
  <File path="examples/repl-bench/fixtures/reopen-sidekick.cjs" as="peer" />
  <TempDir>
    <File path="agent.cjs">{peer}</File>
    <XMD.Build checkout={checkout}>
      <Each in={["interrupted", "saved-draft", "selected-entry"]} let="reason">
        <XMD.Repl columns={160} rows={36} sidekick-agent="node ./agent.cjs" expectExit={true} as="closed">
          <If condition={reason === "selected-entry"}>
            <Terminal.WaitForText text="+ New Round" as="round" />
            <Terminal.Click at={round} />
            <Terminal.WaitForText text="> Round 1 · draft" />
            <Terminal.Type text="Selected round." />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="> Send" />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="1 ✓" />
            <Repl.Focus.Message />
          </If>
          <Terminal.Type text="Check saved exchange." />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="[S] Saved reply confirmed." count={2} />
          <Terminal.WaitForText text="Stop" present={false} />
          <Terminal.Region name="sidekick-composer" focused={true}>
            <Terminal.WaitForText text="Send sidekick a message" />
          </Terminal.Region>
          <If condition={reason === "interrupted"}>
            <Terminal.Type text="Hold this exchange." />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="[U] Hold this exchange." count={2} />
            <Terminal.WaitForText text="[S] working" />
            <Terminal.WaitForText text="Stop" />
          </If>
          <If condition={reason === "saved-draft"}>
            <Terminal.Type text="Keep my draft" />
            <Terminal.Region name="sidekick-composer">
              <Terminal.WaitForText text="Keep my draft" />
            </Terminal.Region>
          </If>
          <Terminal.WaitForText text="[exit]" row={35} as="exit" />
          <Terminal.Click at={exit} />
        </XMD.Repl>
        <AssertEquals actual={closed.exitCode} expected={0} />
        <AssertEquals actual={closed.location.split("/").slice(4).join("/")} expected={reason === "selected-entry" ? "entries/entry-1" : "entries"} />
        <XMD.Repl resume={closed.resume}>
          <Terminal.WaitForText text="[S] Saved reply confirmed." count={2} />
          <If condition={reason === "interrupted"}>
            <Terminal.WaitForText text="[U] Hold this exchange." />
          </If>
          <Terminal.Screenshot name={"reopen-" + reason} />
          <Terminal.Region name="sidekick-composer" focused={false}>
            <Terminal.WaitForText text={reason === "saved-draft" ? "Keep my draft" : "Send sidekick a message"} />
          </Terminal.Region>
        </XMD.Repl>
      </Each>
    </XMD.Build>
  </TempDir>
</Test>

## Pointer focus on Sidekick

<Test name="Clicking any editable row focuses the visible Sidekick composer" timeout="60s">
  <Cwd as="checkout" />
  <XMD.Build checkout={checkout}>
    <XMD.Repl columns={160} rows={36}>
      <Each in={[0, 1, 2]} let="offset">
        <Terminal.Key key="Tab" />
        <Terminal.Region name="sidekick-composer" focused={false}>
          <Terminal.WaitForText text="Send sidekick a message" as="placeholder" />
          <Let as="input" value={{row: placeholder.row + offset, column: placeholder.column}} />
          <Terminal.WaitForText text={offset === 0 ? "Send" : " "} at={input} />
        </Terminal.Region>
        <Terminal.Screenshot name={"composer-blurred-" + offset} />
        <Terminal.Click at={input} />
        <Terminal.Region name="sidekick-composer" focused={true}>
          <Terminal.WaitForText text="Send sidekick a message" />
        </Terminal.Region>
        <Terminal.Key key="x" />
        <Terminal.Region name="sidekick-composer" focused={true}>
          <Terminal.WaitForText text="x" />
        </Terminal.Region>
        <Terminal.Screenshot name={"composer-typed-" + offset} />
        <Terminal.Key key="Backspace" />
        <Terminal.Region name="sidekick-composer" focused={true}>
          <Terminal.WaitForText text="Send sidekick a message" />
        </Terminal.Region>
      </Each>
      <Terminal.WaitForText text="No messages yet." />
    </XMD.Repl>
  </XMD.Build>
</Test>

## Pointer focus on TODO

<Test name="Clicking the composer on TODO edits the same unsent Sidekick draft" timeout="60s">
  <Cwd as="checkout" />
  <XMD.Build checkout={checkout}>
    <XMD.Repl columns={160} rows={36} plugins={["./examples/repl-bench/fixtures/todo-composer.ts"]}>
      <Terminal.Type text="TODO draft A." />
      <Terminal.Key key="Ctrl+J" />
      <Terminal.Type text="TODO draft B" />
      <Terminal.WaitForText text="No messages yet." />
      <Terminal.WaitForText text="TODO 1" row={1} as="todo" />
      <Terminal.Click at={todo} />
      <Terminal.WaitForText text="TODO 1" row={1} bold={true} />
      <Terminal.WaitForText text="☐ Run the checkout tests" />

      <Repl.Focus.Todo />
      <Terminal.Region name="sidekick-composer" focused={false}>
        <Terminal.WaitForText text="TODO draft B" as="second" />
        <Terminal.WaitForText text="TODO draft A." row={second.row - 1} />
        <Let as="input" value={{row: second.row, column: second.column + "TODO draft B".length + 1}} />
        <Terminal.WaitForText text=" " at={input} />
      </Terminal.Region>
      <Terminal.Screenshot name="todo-composer-blurred" />
      <Terminal.Click at={input} />
      <Terminal.Region name="sidekick-composer" focused={true}>
        <Terminal.WaitForText text="TODO draft B" at={second} />
      </Terminal.Region>
      <Terminal.Key key="!" />
      <Terminal.Region name="sidekick-composer" focused={true}>
        <Terminal.WaitForText text="TODO draft B!" at={second} />
      </Terminal.Region>
      <Terminal.WaitForText text="TODO 1" row={1} bold={true} />
      <Terminal.WaitForText text="☐ Run the checkout tests" />
      <Terminal.Screenshot name="todo-composer-edited" />

      <Terminal.WaitForText text="SIDEKICK" row={1} as="sidekick" />
      <Terminal.Click at={sidekick} />
      <Terminal.WaitForText text="SIDEKICK" row={1} bold={true} />
      <Terminal.Region name="sidekick-composer">
        <Terminal.WaitForText text="TODO draft A." row={second.row - 1} />
        <Terminal.WaitForText text="TODO draft B!" at={second} />
      </Terminal.Region>
      <Terminal.WaitForText text="No messages yet." />
      <Terminal.Screenshot name="todo-composer-returned" />
    </XMD.Repl>
  </XMD.Build>
</Test>

## Focused Message across resize

<Test name="Narrowing keeps the Sidekick composer focused and editable through widening" timeout="80s">
  <Cwd as="checkout" />
  <XMD.Build checkout={checkout}>
    <XMD.Repl columns={160} rows={36}>
      <Terminal.Type text="Resize witness A." />
      <Terminal.Key key="Ctrl+J" />
      <Terminal.Type text="Resize witness B" />
      <Terminal.Region name="sidekick-composer" focused={true}>
        <Terminal.WaitForText text="Resize witness B" as="second" />
        <Terminal.WaitForText text="Resize witness A." row={second.row - 1} />
      </Terminal.Region>
      <Terminal.WaitForText text="No messages yet." />
      <Terminal.Screenshot name="message-resize-wide" />
      <Terminal.Resize columns={72} rows={20} />
      <Terminal.WaitForText text="Sessions" row={1} />
      <Terminal.WaitForText text="[exit]" row={19} />
      <Terminal.Screenshot name="message-resize-narrow-before-input" />
      <Repl.Sidekick.ReadComposer as="narrow" />
      <AssertEquals actual={narrow.rows.map(row => row.trim())} expected={["Resize witness A.", "Resize witness B", ""]} />
      <AssertEquals actual={narrow.caret?.row} expected={narrow.top + 1} />
      <Terminal.WaitForText text="* Sidekick" row={1} />
      <Terminal.Key key="!" />
      <Terminal.Region name="sidekick-composer" focused={true}>
        <Terminal.WaitForText text="Resize witness B!" as="second" />
        <Terminal.WaitForText text="Resize witness A." row={second.row - 1} />
      </Terminal.Region>
      <Terminal.WaitForText text="No messages yet." />
      <Terminal.Screenshot name="message-resize-narrow-continued" />
      <Terminal.Resize columns={160} rows={36} />
      <Terminal.WaitForText text="TRANSCRIPT" row={1} />
      <Terminal.Region name="sidekick-composer" focused={true}>
        <Terminal.WaitForText text="Resize witness B!" as="second" />
        <Terminal.WaitForText text="Resize witness A." row={second.row - 1} />
      </Terminal.Region>
      <Terminal.WaitForText text="No messages yet." />
      <Terminal.WaitForText text="[U]" present={false} />
      <Terminal.WaitForText text="[exit]" row={35} />
      <Terminal.Screenshot name="message-resize-wide-return" />
    </XMD.Repl>
  </XMD.Build>
</Test>

## Round result with a waiting message

<Let as="combinedRoundPeer" select="code">
  ~~~~~~xmd
  <WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />
  <Let as="ready" select="code">
  ```xmd
  <Output>Queue fixture ready.</Output>
  ```
  </Let>
  {ready}

  <WhenPrompt template={"{?context}The person says:\n\nStart the held checkout round."} />
  <Let as="submit" select="code">
  `````xmd
  <Let as="entry" select="code">
  ````xmd
  ```sh exec
  printf '%s\n' 'Queue gate held'
  while [ ! -f queue-release ]; do sleep 0.05; done
  printf '%s\n' 'Queue gate released'
  ```
  ````
  </Let>
  <REPL.EntryInput>{entry}</REPL.EntryInput>
  <REPL.Submit />
  `````
  </Let>
  {submit}

  <WhenPrompt template="{?text}" as="combined" />
  <If condition={combined.text.split("Entry entry-1 completed.").length !== 2 || !combined.text.endsWith("The person says:\n\nCheck the tax first.") || combined.text.split("Check the tax first.").length !== 2 || combined.text.includes("Send results later.")}>
    <Fail message={"Unexpected combined request: " + combined.text} />
  </If>
  <Loop max={900}>
    <Try>
      <File path="queue-answer.md" as="release" />
      <If condition={release.trim() === "release"}><Break /></If>
      <Catch>
        ```js eval
        yield* sleep(50);
        return "";
        ```
      </Catch>
    </Try>
  </Loop>
  <File path="queue-answer.md" as="released" />
  <Let as="answer" select="code">
  ```xmd
  <Output>Tax check first. The checkout Round finished.</Output>
  ```
  </Let>
  {answer}

  <WhenPrompt template="{?text}" as="client" />
  <If condition={!client.text.endsWith("Send results later.") || client.text.includes("Entry entry-1 completed.") || client.text.includes("Check the tax first.")}>
    <Fail message={"Unexpected client request: " + client.text} />
  </If>
  <Let as="done" select="code">
  ```xmd
  <Output>Client request received.</Output>
  ```
  </Let>
  {done}
  ~~~~~~
</Let>

<Test name="Follow associates a delivered waiting message with its Round result" timeout="120s">
  <Cwd as="checkout" />
  <TempDir>
    <File path="queue-follow.md">{combinedRoundPeer}</File>
    <Cwd as="scratch" />
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={160} rows={36} waitTimeout="15s" sidekick-agent={scratch + "/queue-follow.md"} expectExit={true} as="closed">
        <Terminal.Type text="Start the held checkout round." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Round 1 · ● running" />
        <Terminal.WaitForText text="Queue gate held" />
        <Terminal.Type text="Check the tax first." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Waiting messages are kept only in this REPL" as="firstNotice" />
        <Terminal.WaitForText text="[U] Check the tax first." row={firstNotice.row + 1} />

        <All>
          <Spawn><XMD.Repl.SidekickPrompt text="Send results later." /></Spawn>
          <Spawn>
            <Terminal.WaitForText text="[C] Send results later." />
            <Terminal.WaitForText text="Waiting messages are kept only in this REPL" as="twoWaiting" />
            <Terminal.Screenshot name="queue-06-waiting" format="png" />
            <File path="queue-release">release</File>

            <Terminal.WaitForText text="Waiting messages are kept only in this REPL" row={twoWaiting.row + 1} />
            <Each in={[[160, 36], [120, 30], [72, 20]]} let="size">
              <Terminal.Resize columns={size[0]} rows={size[1]} />
              <Repl.Focus.Message />
              <Terminal.WaitForText text="Waiting messages are kept only in this REPL" as="remaining" />
              <Terminal.WaitForText text="[C] Send results later." row={remaining.row + 1} />
              <Terminal.WaitForText text="[U] Check the tax first." count={1} />
              <Terminal.WaitForText text="[R] Round 1" as="round" />
              <Terminal.WaitForText text="↳ [X] Round 1 result sent to Sidekick" row={round.row + 1} as="receipt" />
              <Terminal.WaitForText text="sent with Round 1 result" as="sent" />
              <AssertEquals actual={receipt.row < sent.row && sent.row < remaining.row} expected={true} />
              <Terminal.WaitForText text="Tax check first." present={false} />
              <Terminal.Screenshot name={"queue-06-combined-" + size[0]} format="png" />
            </Each>
            <Terminal.Resize columns={160} rows={36} />
            <XMD.Repl.SidekickStatus as="beforeAnswer" />
            <AssertEquals actual={beforeAnswer.canonical[0].completed.length} expected={2} />
            <File path="queue-answer.md">release</File>
            <Terminal.WaitForText text="[S] Tax check first." />
            <Terminal.WaitForText text="Client request received." />
            <Terminal.WaitForText text="Waiting messages are kept only in this REPL" present={false} />
            <Terminal.Screenshot name="queue-06-answered" format="png" />
          </Spawn>
        </All>
        <XMD.Repl.SidekickStatus as="afterAnswer" />
        <AssertEquals actual={afterAnswer.canonical[0].completed.length} expected={4} />
        <Repl.Focus.Message />
        <Terminal.Key key="Ctrl+C" />
      </XMD.Repl>

      <AssertEquals actual={closed.exitCode} expected={0} />
      <XMD.Repl resume={closed.resume} columns={72} rows={20}>
        <Repl.Focus.Message />
        <Terminal.WaitForText text="[U] Check the tax first." as="savedMessage" />
        <Terminal.WaitForText text="[S] Tax check first." count={1} />
        <Terminal.WaitForText text="[C] Send results later." count={1} />
        <Terminal.WaitForText text="Waiting messages are kept only in this REPL" present={false} />
        <Terminal.Scroll at={savedMessage} delta={-2} />
        <Terminal.WaitForText text="[R] Round 1" />
        <Terminal.WaitForText text="Round 1 result sent to Sidekick with 1 waiting message" as="savedReceipt" />
        <Terminal.WaitForText text="[U] Check the tax first. · sent with Round 1 result" count={1} />
        <Terminal.Screenshot name="queue-06-reopened" format="png" />
        <Terminal.Click at={savedReceipt} />
        <Terminal.WaitForText text="Show recorded feedback" />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>

## Waiting messages

<Cwd as="checkout" />
<Let as="heldSidekick" select="code">
  ````xmd
  <WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />
  <Let as="ready" select="code">
  ```xmd
  <Output>Sidekick fixture ready.</Output>
  ```
  </Let>
  {ready}
  <WhenPrompt template={"{?context}The person says:\n\nHello World!"} />

  ```js eval
  yield* sleep(60_000);
  return "";
  ```
  ````
</Let>

<Test name="Enqueue and remove waiting messages during one held Sidekick turn" timeout="60s">
  <TempDir>
    <Cwd as="scratch" />
    <File path="sidekick.md">{heldSidekick}</File>
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={160} rows={36} sidekick-agent={scratch + "/sidekick.md"}>
        <Terminal.WaitForText text="∞" as="controls" />
        <Terminal.WaitForText text="Send" row={controls.row} />
        <Terminal.Screenshot name="queue-idle" />
        <Terminal.Type text="Hello World!" />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="[S] working" />
        <Terminal.WaitForText text="Stop" row={controls.row} as="stop" />
        <Terminal.WaitForText text="∞" row={controls.row} as="loop" />
        <Terminal.WaitForText text="Enqueue" row={controls.row} as="emptyEnqueue" />
        <AssertEquals actual={stop.column < loop.column && loop.column < emptyEnqueue.column} expected={true} />
        <Terminal.Screenshot name="queue-empty-working" />
        <Terminal.Key key="Enter" />
        <Terminal.Click at={emptyEnqueue} />
        <Terminal.Focus target="sidekick-composer" />
        <Terminal.WaitForText text="Waiting messages are kept only in this REPL." present={false} />

        <Terminal.Type text="Check the receipt." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="[U] Check the receipt." count={1} />
        <Terminal.Region name="sidekick-composer">
          <Terminal.WaitForText text="Send sidekick a message" />
        </Terminal.Region>
        <Terminal.Screenshot name="queue-after-enter" />

        <Terminal.Type text="Check the tax." />
        <Terminal.Region name="sidekick-composer">
          <Terminal.WaitForText text="Check the tax." />
        </Terminal.Region>
        <Terminal.WaitForText text="Enqueue" at={emptyEnqueue} as="enqueue" />
        <Terminal.Screenshot name="queue-before-click" />
        <Terminal.Click at={enqueue} />
        <Terminal.WaitForText text="[U] Check the tax." as="tax" />
        <Terminal.Screenshot name="queue-two-waiting" />
        <Terminal.WaitForText text="Waiting messages are kept only in this REPL." as="notice" />
        <Terminal.WaitForText text="[U] Check the receipt." as="receipt" />
        <Terminal.WaitForText text="[U] Check the receipt." count={1} />
        <Terminal.WaitForText text="[U] Check the tax." count={1} />
        <AssertEquals actual={receipt.row} expected={notice.row + 1} />
        <AssertEquals actual={tax.row} expected={notice.row + 2} />
        <AssertEquals actual={tax.row + 1} expected={controls.row} />
        <Terminal.Region name="sidekick-composer">
          <Terminal.WaitForText text="Send sidekick a message" />
        </Terminal.Region>

        <Terminal.WaitForText text="X" row={receipt.row} as="removeReceipt" />
        <Terminal.Click at={removeReceipt} />
        <Terminal.WaitForText text="[U] Check the receipt." present={false} />
        <Terminal.WaitForText text="[U] Check the tax." as="tax" />
        <Terminal.Screenshot name="queue-after-remove-first" />
        <Terminal.WaitForText text="Waiting messages are kept only in this REPL." as="notice" />
        <AssertEquals actual={tax.row} expected={notice.row + 1} />

        <Terminal.WaitForText text="X" row={tax.row} as="removeTax" />
        <Terminal.Click at={removeTax} />
        <Terminal.WaitForText text="Waiting messages are kept only in this REPL." present={false} />
        <Terminal.Screenshot name="queue-after-remove-last" />
        <Terminal.WaitForText text="[U] Check the tax." present={false} />
        <Terminal.WaitForText text="[U] Hello World!" count={2} />
        <Terminal.WaitForText text="[S] working" />
        <Terminal.WaitForText text="Stop" row={controls.row} />
        <Terminal.WaitForText text="Enqueue" row={controls.row} />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>

<Cwd as="checkout" />
<Each in={[[160, 36, 5, 2], [120, 30, 4, 3], [72, 20, 3, 4]]} let="size">
  <Test name={"Seven waiting messages show both queue edges at " + size[0] + " columns"} timeout="90s">
    <TempDir>
      <XMD.Build checkout={checkout}>
        <XMD.Repl columns={size[0]} rows={size[1]} sidekick-agent={checkout + "/examples/repl-bench/fixtures/repl-ui-queue.md"} waitTimeout="10s">
          <Terminal.Type text="Start the held checkout round." />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="1 ●" timeout="45s" />
          <If condition={size[0] === 72}>
            <Terminal.WaitForText text="Stop  ∞  Enqueue" />
          </If>
          <Repl.Focus.Message />
          <Each in={[1, 2, 3, 4, 5, 6, 7]} let="number">
            <Terminal.Region name="sidekick-composer">
              <Terminal.Type text={"Queue witness " + number} />
              <Terminal.WaitForText text={"Queue witness " + number} />
              <Terminal.Key key="Enter" />
              <Terminal.WaitForText text={"Queue witness " + number} present={false} />
              <Terminal.WaitForText text="Send sidekick a message" />
            </Terminal.Region>
          </Each>

          <Terminal.WaitForText text="Waiting messages are kept only in this REPL" as="notice" />
          <Terminal.WaitForText text="Queue witness 1" row={notice.row + 1} as="first" />
          <Terminal.WaitForText text="Send sidekick a message" as="composer" />
          <Terminal.WaitForText text="Round 1 · ● running" as="conversation" />
          <AssertEquals actual={conversation.row < notice.row} expected={true} />
          <Each in={[1, 2, 3, 4, 5, 6, 7]} let="number">
            <If condition={number <= size[2]}>
              <Terminal.WaitForText text={"Queue witness " + number} row={notice.row + number} />
            </If>
            <If condition={number > size[2]}>
              <Terminal.WaitForText text={"Queue witness " + number} present={false} />
            </If>
          </Each>
          <Terminal.Screenshot name="queue-top" />
          <Terminal.WaitForText text="↓ more" row={notice.row} />
          <Terminal.WaitForText text="↑" row={notice.row} present={false} />
          <Terminal.Scroll at={first} delta={1} />
          <Terminal.WaitForText text="Queue witness 1" present={false} />
          <Terminal.Screenshot name="queue-first-wheel" />
          <Terminal.WaitForText text="↑↓ more" row={notice.row} />
          <Each in={[1, 2, 3, 4, 5, 6, 7]} let="number">
            <If condition={number >= size[3] && number < size[3] + size[2]}>
              <Terminal.WaitForText text={"Queue witness " + number} row={notice.row + number - size[3] + 1} />
            </If>
            <If condition={number < size[3] || number >= size[3] + size[2]}>
              <Terminal.WaitForText text={"Queue witness " + number} present={false} />
            </If>
          </Each>
          <Terminal.Scroll at={first} delta={1} />
          <Terminal.WaitForText text="Queue witness 7" row={notice.row + size[2]} />
          <Terminal.Screenshot name="queue-end" />
          <Terminal.WaitForText text="↑ more" row={notice.row} />

          <Each in={[1, 2, 3, 4, 5, 6, 7]} let="number">
            <If condition={number <= 7 - size[2]}>
              <Terminal.WaitForText text={"Queue witness " + number} present={false} />
            </If>
            <If condition={number > 7 - size[2]}>
              <Terminal.WaitForText text={"Queue witness " + number} row={notice.row + number - 7 + size[2]} />
            </If>
          </Each>
          <Terminal.WaitForText text="Send sidekick a message" row={composer.row} />
          <Terminal.WaitForText text="Round 1 · ● running" row={conversation.row} />
          <Terminal.Type text="Still drafting" />
          <Terminal.Region name="sidekick-composer" focused={true}>
            <Terminal.WaitForText text="Still drafting" />
          </Terminal.Region>
        </XMD.Repl>
      </XMD.Build>
    </TempDir>
  </Test>
</Each>

<Cwd as="checkout" />
<Each in={[{name: "empty", waiting: false, message: "Observation barrier."}, {name: "waiting", waiting: true, message: "Check the tax first."}]} let="mode">
  <Test name={"Turning Follow off lets the Round finish with the " + mode.name + " queue"} timeout="90s">
    <TempDir>
      <XMD.Build checkout={checkout}>
        <XMD.Repl columns={160} rows={36} plugins={[checkout + "/examples/repl-bench/fixtures/follow-off.ts"]} sidekick-agent="bench-follow-off" waitTimeout="12s" expectExit={true} as="closed">
          <Terminal.Type text="Start the held checkout round." />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Round 1 · ● running" />
          <Terminal.WaitForText text="Queue gate held" />
          <If condition={mode.waiting}>
            <Terminal.Type text={mode.message} />
            <Terminal.WaitForText text="Enqueue" as="enqueue" />
            <Terminal.Click at={enqueue} />
            <Terminal.WaitForText text="Waiting messages are kept only in this REPL" as="notice" />
            <Terminal.WaitForText text={mode.message} row={notice.row + 1} />
          </If>

          <Terminal.WaitForText text="∞" as="toggle" />
          <Terminal.WaitForText text="· Follow off, won’t continue" present={false} />
          <Terminal.Click at={toggle} />
          <Terminal.WaitForText text="Round 1 · ● running · Follow off, won’t continue" />
          <Terminal.Screenshot name={mode.name + "-running-off"} />

          <File path="queue-release">release</File>
          <Terminal.WaitForText text="Entry 1 · ✓ COMPLETED ›" />
          <Terminal.WaitForText text="Round 1 completed · not sent, because Follow is off" />
          <Terminal.WaitForText text="[X]" present={false} />
          <If condition={mode.waiting}>
            <Terminal.WaitForText text="Waiting messages are kept only in this REPL" present={false} />
            <Terminal.WaitForText text={"[U] " + mode.message} />
          </If>
          <Terminal.Screenshot name={mode.name + "-completed"} />
          <Terminal.WaitForText text="+ New Round" as="newRound" />
          <Terminal.Click at={newRound} />
          <Terminal.WaitForText text="Round 2 · draft" />
          <Terminal.WaitForText text="Entry 1 · ✓ COMPLETED ›" as="round" />
          <Terminal.Click at={round} />
          <Terminal.WaitForText text="Command stdout" as="stdout" />
          <Terminal.WaitForText text="Queue gate released" row={stdout.row + 2} />
          <Terminal.Screenshot name={mode.name + "-inspected"} />

          <If condition={!mode.waiting}>
            <Repl.Focus.Message />
            <Terminal.Type text={mode.message} />
            <Terminal.Key key="Enter" />
          </If>
          <File path="acknowledge-request">release</File>
          <Terminal.WaitForText text="[S] Ordinary request received." />
          <Terminal.WaitForText text="Waiting messages are kept only in this REPL" present={false} />
          <Terminal.WaitForText text="[X]" present={false} />
          <Terminal.Screenshot name={mode.name + "-acknowledged"} />
          <Repl.Focus.Message />
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>
        <AssertEquals actual={closed.exitCode} expected={0} />
        <File path="requests.json" as="records" />
        <Let as="requests" value={JSON.parse(records)} />
        <AssertEquals actual={requests.map(request => request.split("The person says:\n\n").at(-1))} expected={["Start the held checkout round.", mode.message]} />
        <AssertEquals actual={requests.some(request => request.includes("Entry entry-1 completed.") || request.includes("Queue gate released"))} expected={false} />
        <Json value={requests} />
      </XMD.Build>
    </TempDir>
  </Test>
</Each>

<Test name="Follow on sends the completed Round result without a skipped-delivery note" timeout="90s">
  <TempDir>
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={160} rows={36} plugins={[checkout + "/examples/repl-bench/fixtures/follow-off.ts"]} sidekick-agent="bench-follow-off" waitTimeout="12s" expectExit={true} as="closed">
        <Terminal.Type text="Start the held checkout round." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Round 1 · ● running" />
        <Terminal.WaitForText text="Queue gate held" />
        <File path="queue-release">release</File>
        <Terminal.WaitForText text="Entry 1 · ✓ COMPLETED ›" />
        <Terminal.WaitForText text="Command stdout" as="stdout" />
        <Terminal.WaitForText text="Queue gate released" row={stdout.row + 2} />
        <File path="acknowledge-request">release</File>
        <Terminal.WaitForText text="[S] Ordinary request received." />
        <Terminal.WaitForText text="[X] Round 1 result sent to Sidekick" />
        <Terminal.WaitForText text="Round 1 completed · not sent, because Follow is off" present={false} />
        <Terminal.Screenshot name="follow-on-completed" />
        <Repl.Focus.Message />
        <Terminal.Key key="Ctrl+C" />
      </XMD.Repl>
      <AssertEquals actual={closed.exitCode} expected={0} />
      <File path="requests.json" as="records" />
      <Let as="requests" value={JSON.parse(records)} />
      <AssertEquals actual={requests.length} expected={2} />
      <AssertEquals actual={requests[0].split("The person says:\n\n").at(-1)} expected="Start the held checkout round." />
      <AssertStringIncludes actual={requests[1]} expected="Entry entry-1 completed." />
      <AssertEquals actual={requests[1].includes("The person says:")} expected={false} />
      <Json value={requests} />
    </XMD.Build>
  </TempDir>
</Test>

<Test name="A held Sidekick Round renders Follow on and the gold Follow-off suffix" timeout="60s">
  <Cwd as="checkout" />
  <TempDir as="captures">
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={160} rows={36} plugins={[checkout + "/examples/repl-bench/fixtures/follow-off.ts"]} sidekick-agent="bench-follow-off" waitTimeout="12s">
        <Terminal.Type text="Start the held checkout round." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Round 1 · ● running" />
        <Terminal.WaitForText text="Queue gate held" />
        <Terminal.WaitForText text="∞" as="toggle" />
        <Terminal.Screenshot name="held-follow-on" />
        <Terminal.WaitForText text="· Follow off, won’t continue" present={false} />
        <Terminal.Click at={toggle} />
        <Terminal.WaitForText text="Round 1 · ● running · Follow off, won’t continue" />
        <Terminal.Screenshot name="held-follow-off" />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
  <Let as="images" value={captures.split("\n").map(line => line.trim()).filter(line => line.startsWith(checkout + "/.bench/") && line.endsWith(".svg"))} />
  <AssertEquals actual={images.map(path => path.slice(path.lastIndexOf("/") + 1))} expected={["held-follow-on.svg", "held-follow-off.svg"]} />
  <File path={images[0].slice(checkout.length + 1)} as="before" />
  <File path={images[1].slice(checkout.length + 1)} as="after" />
  <AssertMatch actual={before.match(/<tspan[^>]*> *∞ *<\/tspan>/)?.[0] ?? ""} expected={/<tspan[^>]*fill="#7ed3e8"[^>]*> *∞ *<\/tspan>/} />
  <AssertMatch actual={after.match(/<tspan[^>]*> · Follow off, won’t continue<\/tspan>/)?.[0] ?? ""} expected={/<tspan[^>]*fill="#c99a3f"[^>]*> · Follow off, won’t continue<\/tspan>/} />
</Test>

## Queue hold after Stop or reply failure

Each case starts with a provider-acknowledged turn that stays active until
Stop or a controlled reply failure. The provider records the ordered messages
before allowing their replies to stream.

<Each in={["empty-stop", "last-after-stop", "failure", "resume"]} let="mode">
  <Test name={"Sidekick queue hold: " + mode} timeout="90s">
    <TempDir>
      <File path="queue-case">{mode}</File>
      <XMD.Build checkout={checkout}>
        <XMD.Repl columns={160} rows={36} sidekick-agent="bench-queue-hold" plugins={[checkout + "/examples/repl-bench/fixtures/queue-hold.ts"]}>
          <Terminal.WaitForText text="∞" as="controls" />
          <If condition={mode === "resume"}>
            <Terminal.Click at={controls} />
            <Terminal.WaitForText text="+ New Round" as="round" />
            <Terminal.Click at={round} />
            <Terminal.Type text={"```sh exec\nprintf '%s\\n' 'Independent Round running.'\nwhile [ ! -f round-release ]; do sleep 0.05; done\nprintf '%s\\n' 'Round finished.'\n```"} />
            <Terminal.WaitForText text="✎ draft" as="draft" />
            <Terminal.WaitForText text="Send" row={draft.row} as="runRound" />
            <Terminal.Click at={runRound} />
            <Terminal.WaitForText text="Independent Round running." />
          </If>

          <Repl.Focus.Message />
          <Terminal.Type text="Hold the active request." />
          <Terminal.WaitForText text="Send" row={controls.row} as="start" />
          <Terminal.Click at={start} />
          <Terminal.WaitForText text="Provider turn held." />
          <Terminal.WaitForText text="[U] Hold the active request." />
          <If condition={mode !== "empty-stop"}>
            <Each in={["Withdraw the first message.", mode === "resume" ? "Deliver the next message." : "Withdraw the last message."]} let="message">
              <Repl.Focus.Message />
              <Terminal.Type text={message} />
              <Terminal.WaitForText text="Enqueue" row={controls.row} as="enqueue" />
              <Terminal.Click at={enqueue} />
              <Terminal.WaitForText text={"[U] " + message} />
            </Each>
          </If>
          <If condition={mode === "failure"}>
            <File path="fail-reply">release</File>
            <Terminal.WaitForText text="× Sidekick reply failed" />
            <Terminal.Key key="Escape" />
          </If>
          <If condition={mode !== "failure"}>
            <Terminal.WaitForText text="Stop" row={controls.row} as="stop" />
            <Terminal.Click at={stop} />
          </If>
          <Terminal.WaitForText text="Enqueue" row={controls.row} present={false} />
          <Terminal.WaitForText text="Send" row={controls.row} />
          <Terminal.Screenshot name={mode + "-settled"} />
          <If condition={mode !== "empty-stop"}>
            <Terminal.WaitForText text="[Resume queue]" row={controls.row} />
            <Terminal.WaitForText text="[U] Withdraw the first message." as="first" />
            <Terminal.WaitForText text={mode === "resume" ? "[U] Deliver the next message." : "[U] Withdraw the last message."} as="second" />
            <AssertEquals actual={second.row} expected={first.row + 1} />
            <Terminal.WaitForText text="X" row={first.row} as="removeFirst" />
            <Terminal.Click at={removeFirst} />
            <Terminal.WaitForText text="[U] Withdraw the first message." present={false} />
            <Terminal.WaitForText text={mode === "resume" ? "[U] Deliver the next message." : "[U] Withdraw the last message."} as="remaining" />
            <Terminal.WaitForText text="[Resume queue]" row={controls.row} />
            <Terminal.Screenshot name={mode + "-one-waiting"} />
            <Terminal.WaitForText text={mode === "failure" ? "Held · Sidekick reply failed" : "Held · Sidekick stopped"} />
            <If condition={mode !== "resume"}>
              <Terminal.WaitForText text="X" row={remaining.row} as="removeLast" />
              <Terminal.Click at={removeLast} />
              <Terminal.WaitForText text="Waiting messages are kept only in this REPL." present={false} />
            </If>
          </If>

          <Terminal.Screenshot name={mode + "-before-delivery"} />
          <File path="provider-records.json" as="before" />
          <AssertEquals actual={before} expected={'["Hold the active request."]'} />
          <If condition={mode === "resume"}>
            <Terminal.WaitForText text="Entry 1 running" row={0} />
            <Terminal.WaitForText text="[Resume queue]" row={controls.row} as="resume" />
            <Terminal.Click at={resume} />
          </If>
          <Let as="witness" value={mode === "resume" ? "Deliver the next message." : "Fresh question " + mode + "?"} />
          <If condition={mode !== "resume"}>
            <Terminal.WaitForText text="[Resume queue]" present={false} />
            <Terminal.WaitForText text="Held · Sidekick" present={false} />
            <Repl.Focus.Message />
            <Terminal.Type text={witness} />
            <Terminal.Region name="sidekick-composer">
              <Terminal.WaitForText text={witness} />
            </Terminal.Region>
            <Terminal.WaitForText text="Send" row={controls.row} as="send" />
            <Terminal.Click at={send} />
          </If>
          <Terminal.WaitForText text="[S] Next message acknowledged." count={2} />
          <Terminal.WaitForText text="Send" row={controls.row} />
          <Terminal.WaitForText text="[Resume queue]" present={false} />
          <Terminal.WaitForText text="Waiting messages are kept only in this REPL." present={false} />
          <File path="provider-records.json" as="after" />
          <AssertEquals actual={after} expected={'["Hold the active request.","' + witness + '"]'} />
          <If condition={mode === "resume"}>
            <Terminal.WaitForText text="Entry 1 running" row={0} />
            <File path="round-release">release</File>
            <Terminal.WaitForText text="Round finished." />
          </If>
          <Terminal.Screenshot name={mode + "-acknowledged"} />
          <Json value={{mode, before, after}} />
        </XMD.Repl>
      </XMD.Build>
    </TempDir>
  </Test>
</Each>

## Cancelling waiting ACP prompts

<Cwd as="checkout" />
<Let as="journalReader" select="code">
  ```python
  import json
  from pathlib import Path

  frame = Path(Path("frame-path").read_text().strip())
  home = Path(json.loads((frame.parent / "run.json").read_text())["home"])
  logs = list(home.rglob("sidekick.jsonl"))
  assert len(logs) == 1, logs
  requests = []
  exchanges = []
  for line in logs[0].read_text().splitlines():
      event = json.loads(json.loads(line).get("event", "{}"))
      call = event.get("description", {})
      if call.get("type") == "agent_prompt":
          requests.append(call["input"])
          exchanges.append(event)
  assert requests and "Initialize this Sidekick for an ACP attachment." in requests[0]
  frame.with_suffix(".exchanges.json").write_text(json.dumps(exchanges, indent=2))
  frame.with_suffix(".requests.json").write_text(json.dumps(requests, indent=2))
  Path("exchanges.json").write_text(json.dumps(exchanges))
  Path("persons.json").write_text(json.dumps([text.rsplit("The person says:\n\n", 1)[-1] for text in requests[1:]]))
  ```
</Let>

<Let as="admissionReader" select="code">
  ```python
  import json
  from pathlib import Path
  frame = Path(Path("frame-path").read_text().strip())
  home = Path(json.loads((frame.parent / "run.json").read_text())["home"])
  journal, = home.rglob("sidekick.jsonl")
  records = map(json.loads, journal.read_text().splitlines())
  messages = [row["text"] for row in records if row["kind"] == "message"]
  frame.with_suffix(".admitted.json").write_text(json.dumps(messages))
  Path("admitted.json").write_text(json.dumps(messages))
  ```
</Let>
<Let as="attachmentSetup" select="code">
  ~~~~xmd
  <WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />
  <Let as="ready" select="code">
  ```xmd
  <Output>Attachment fixture ready.</Output>
  ```
  </Let>
  {ready}
  ~~~~
</Let>
<Let as="queueClient" select="code">
  ```python
  import json
  import os
  from pathlib import Path
  import queue
  import subprocess
  import sys
  import threading

  number = int(sys.argv[1])
  text = {411: "Client amber.", 412: "Client jade."}[number]
  frame = Path(Path("client-frame").read_text().strip())
  run = json.loads((frame.parent / "run.json").read_text())
  descriptor = str(Path(run["home"]).resolve() / "sidekick.json")
  command = run["command"][:run["command"].index("repl")] + ["sidekick", "acp", "--attach", descriptor]
  proc = subprocess.Popen(command, cwd=run["cwd"], env={**os.environ,"DENO_DIR":run["denoDir"],"HOME":run["home"]}, stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, stderr=(frame.parent / f"client-{number}.stderr").open("w"), text=True)
  traffic = frame.parent / f"client-{number}.jsonl"
  inbox = queue.Queue()
  def read():
      for line in proc.stdout:
          inbox.put(json.loads(line))
      inbox.put(None)
  threading.Thread(target=read, daemon=True).start()
  def record(direction, value):
      with traffic.open("a") as log:
          print(json.dumps([direction, value]), file=log)
  def request(i, method, params):
      body = dict(jsonrpc="2.0", id=i, method=method, params=params)
      record("sent", body)
      print(json.dumps(body), file=proc.stdin, flush=True)
      while True:
          reply = inbox.get(timeout=35)
          record("received", reply)
          if reply is None:
              return {"transport": "EOF before reply"}
          if reply.get("id") == i:
              return reply
  try:
      assert "result" in request(1, "initialize", {"protocolVersion": 1, "clientCapabilities": {}})
      session = request(2, "session/new", {"cwd": run["cwd"], "mcpServers": []})["result"]["sessionId"]
      Path(f"session-{number}.txt").write_text(session)
      reply = request(number, "session/prompt", {"sessionId": session, "prompt": [{"type":"text","text":text}]})
  except queue.Empty:
      reply = {"transport": "unanswered at 35 seconds"}
  finally:
      proc.stdin.close()
      try:
          proc.wait(timeout=3)
      except subprocess.TimeoutExpired:
          proc.terminate()
          proc.wait()
  Path(f"reply-{number}.json").write_text(json.dumps(reply))
  (frame.parent / f"reply-{number}.json").write_text(json.dumps(reply))
  ```
</Let>
<Let as="clientHold" select="code">
  ~~~~xmd
  <WhenPrompt template={"{?context}The person says:\n\nHold queue."} />
  <Loop max={1200}>
    <Try>
      <File path="release.md" as="release" />
      <Break />
      <Catch>
        ```js eval
        yield* sleep(50);
        return "";
        ```
      </Catch>
    </Try>
  </Loop>
  <Let as="done" value={"<Output>Gate released.</Output>"} />
  {done}
  ~~~~
</Let>
<Let as="clientAck" select="code">
  ~~~~xmd
  <WhenPrompt template="{?context}" as="call" />
  <Let as="reply" value={"<Output>Received " + call.context.split("\n").at(-1) + "</Output>"} />
  {reply}
  ~~~~
</Let>
<Each in={["remove", "exit", "Control-C"]} let="path">
  <Test name={"A queued ACP request belongs to its connected client (" + path + ")"} timeout="130s">
    <TempDir>
      <Cwd as="scratch" />
      <File path="admitted.py">{admissionReader}</File>
      <File path="client.py">{queueClient}</File>
      <File path="requests.py">{journalReader}</File>
      <Let as="peer" value={[attachmentSetup,clientHold,clientAck,clientAck,clientAck].join("\n")} />
      <File path="peer.md">{peer}</File>
      <XMD.Build checkout={checkout}>
        <XMD.Repl sidekick-agent={scratch + "/peer.md"} columns={160} rows={36} waitTimeout="15s" expectExit={true} as="closed">
          <Terminal.Type text="Hold queue." />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="[S] working" />
          <Terminal.Type text="Local cobalt." />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="[U] Local cobalt." />
          <Terminal.Screenshot name="connected" as="clientFrame" />
          <File path="client-frame">{clientFrame}</File>
          <All>
            <Spawn>
              ```sh exec
              python3 client.py 411
              ```
            </Spawn>
            <Spawn>
              <Terminal.WaitForText text="[C] Client amber." />
              <Terminal.Type text="Local violet." />
              <Terminal.Key key="Enter" />
              <Terminal.WaitForText text="[U] Local violet." />
              <All>
                <Spawn>
                  ```sh exec
                  python3 client.py 412
                  ```
                </Spawn>
                <Spawn>
                  <Terminal.WaitForText text="[C] Client jade." />
                  <Terminal.WaitForText text="[U] Local cobalt." as="head" />
                  <Terminal.WaitForText text="[C] Client amber." row={head.row + 1} />
                  <Terminal.WaitForText text="[U] Local violet." row={head.row + 2} />
                  <Terminal.WaitForText text="[C] Client jade." row={head.row + 3} />
                  <Terminal.Screenshot name={path === "Control-C" ? "interrupt-queued" : "interleaved"} />
                  <If condition={path === "remove"}>
                    <Terminal.WaitForText text="[C] Client amber." as="amber" />
                    <Terminal.WaitForText text="X" row={amber.row} as="remove" />
                    <Terminal.Click at={remove} />
                    <Terminal.WaitForText text="[C] Client amber." present={false} />
                    <Terminal.Screenshot name="removed" />
                    ```sh exec
                    python3 - <<'PYTHON'
                    import time
                    from pathlib import Path
                    deadline = time.monotonic() + 15
                    while not Path("reply-411.json").exists():
                        assert time.monotonic() < deadline, "client 411 did not settle while the provider was held"
                        time.sleep(0.05)
                    PYTHON
                    ```
                    <File path="release.md">release</File>
                    ```sh exec
                    python3 - <<'PYTHON'
                    import time
                    from pathlib import Path
                    deadline = time.monotonic() + 45
                    while not Path("reply-412.json").exists():
                        assert time.monotonic() < deadline, "client 412 did not settle"
                        time.sleep(0.05)
                    PYTHON
                    ```
                    <Terminal.WaitForText text="[S] working" present={false} />
                    <Terminal.Screenshot name="delivered" as="frame" />
                    <File path="frame-path">{frame}</File>
                    ```sh exec
                    python3 requests.py
                    ```
                    <Terminal.WaitForText text="[C] Client jade." count={2} />
                    <Terminal.WaitForText text=" X " present={false} />
                  </If>
                  <If condition={path === "Control-C"}>
                    <Terminal.Key key="Ctrl+C" />
                    <Else>
                      <Terminal.WaitForText text="[exit]" as="exit" />
                      <Terminal.Click at={exit} />
                    </Else>
                  </If>
                </Spawn>
              </All>
            </Spawn>
          </All>
        </XMD.Repl>
        <AssertEquals actual={closed.exitCode} expected={0} />
        <If condition={path !== "remove"}>
          <XMD.Repl resume={closed.resume}>
            <Terminal.WaitForText text={"session " + closed.location.split("/")[3]} row={0} />
            <Terminal.WaitForText text="SIDEKICK" row={1} />
            <Terminal.Screenshot name={path === "Control-C" ? "restored-client-interrupt" : "restored-client"} as="frame" />
            <File path="frame-path">{frame}</File>
            ```sh exec
            python3 requests.py
            python3 admitted.py
            ```
            <File path="admitted.json" as="history" />
            <AssertEquals actual={JSON.parse(history).filter(t => t === "Client amber." || t === "Client jade.")} expected={[]} />
            <Terminal.WaitForText text="Client amber." present={false} />
            <Terminal.WaitForText text="Client jade." present={false} />
          </XMD.Repl>
        </If>
        <File path="persons.json" as="log" />
        <Let as="waiting" value={JSON.parse(log).filter(q => !q.endsWith("Hold queue."))} />
        <AssertEquals actual={waiting} expected={path === "remove" ? ["Local cobalt.","Local violet.","Client jade."] : []} />
        <File path="session-411.txt" as="amberSession" />
        <File path="session-412.txt" as="jadeSession" />
        <AssertEquals actual={amberSession === jadeSession} expected={false} />
        <File path="reply-411.json" as="amberReply" />
        <File path="reply-412.json" as="jadeReply" />
        <Let as="responses" value={[amberReply, jadeReply].map(raw => JSON.parse(raw))} />
        <Let as="outcomes" value={responses.map(r => [r.id, r.result?.stopReason ?? {error:r.error, transport:r.transport}])} />
        <AssertEquals actual={outcomes} expected={[[411,"cancelled"],[412,path === "remove" ? "end_turn" : "cancelled"]]} />
        <Let as="exchanges" value={responses.map(r => r.result._meta["executablemd.sidekick-exchange/v1"])} />
        <AssertEquals actual={exchanges.map(exchange => [exchange.joined, exchange.message === null])} expected={[[true, true], [true, path !== "remove"]]} />
      </XMD.Build>
    </TempDir>
  </Test>
</Each>
