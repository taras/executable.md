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
      <Terminal.WaitForText text="∞" at={{row: grown.top - 2, column: loop.column}} />
      <Terminal.WaitForText text="Send" at={{row: grown.top - 2, column: send.column}} />
      <Terminal.Screenshot name="composer-wrap-grown" />

      <Each in={Array.from(extension)} let="character">
        <Terminal.Key key="Backspace" />
      </Each>
      <Terminal.Region name="sidekick-composer">
        <Terminal.WaitForText text="! " />
      </Terminal.Region>
      <Repl.Sidekick.ReadComposer as="shrunk" />
      <AssertEquals actual={shrunk} expected={wrapped} msg="Deleting across the soft wrap restores the three-row frame" />
      <Terminal.WaitForText text="∞" at={{row: shrunk.top - 2, column: loop.column}} />
      <Terminal.WaitForText text="Send" at={{row: shrunk.top - 2, column: send.column}} />
      <Terminal.Screenshot name="composer-wrap-shrunk" />
    </XMD.Repl>
  </XMD.Build>
</Test>

## Running Round activity

<Test name="One Sidekick Round shows its agent's live activity and opens its saved Output" timeout="90s">
  <Cwd as="checkout" />
  <Let as="fixtures" value={checkout + "/examples/repl-bench/fixtures"} />
  <TempDir>
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={160} rows={36} plugins={[fixtures + "/running-round.ts"]} scenario={fixtures + "/running-round.md"}>
        <Terminal.Type text="Review checkout." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="[R] Round 1 · ● running" count={1} timeout="15s" />
        <Terminal.WaitForText text="Round 1 · ● running" as="round" />
        <Terminal.WaitForText text="claude · coder ·" present={false} />
        <Terminal.WaitForText text="Waiting for agent update" present={false} />
        <Terminal.WaitForText text="↳ Started by Sidekick" row={round.row + 2} />
        <Terminal.WaitForText text="Sidekick · waiting for Round 1" row={round.row + 3} />
        <Terminal.Screenshot name="round-before-prompt" />

        <File path="start">release</File>
        <Terminal.WaitForText text="claude · coder · Waiting for agent update" at={{row: round.row + 1, column: round.column}} />
        <Terminal.WaitForText text="Sidekick · waiting for Round 1" row={round.row + 4} />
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
        <Terminal.WaitForText text="Sidekick" row={0} bold={true} />
        <Terminal.WaitForText text="[R] Round 1 · ● running" as="link" />
        <Terminal.Screenshot name="round-narrow-conversation" />
        <Terminal.Click at={link} />
        <Terminal.WaitForText text="Rounds" row={0} />
        <Terminal.WaitForText text="Round 1" row={2} />
        <Terminal.WaitForText text='name="coder"' />
        <Terminal.Screenshot name="round-selected-by-pointer" />

        <Repl.Focus.RightReading />
        <Terminal.WaitForText text="Sidekick" row={0} bold={true} />
        <Terminal.WaitForText text="[U] Review checkout." />
        <Loop max={8}>
          <Try>
            <Terminal.WaitForText text="[R] Round 1 · ● running" focused={true} timeout="200ms" />
            <Break />
            <Catch><Terminal.Key key="Alt+ArrowDown" /></Catch>
          </Try>
        </Loop>
        <Terminal.WaitForText text="[R] Round 1 · ● running" focused={true} />
        <Terminal.Screenshot name="round-reading-focus" />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Rounds" row={0} />
        <Terminal.WaitForText text="Round 1" row={2} />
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
        <Try>
          <Terminal.WaitForText text="Round 1 · ● running" as="round" timeout="15s" />
          <Catch as="failure">
            <Try>
              <XMD.Repl.SidekickStatus timeout="2s" as="status" />
              <Catch as="unavailable">
                <Fail message={failure.message + "\nSidekick status unavailable: " + unavailable.message} />
              </Catch>
            </Try>
            <Fail message={failure.message + "\nSidekick busy=" + status.busy + ", phase=" + (status.exchange?.activity?.phase ?? "none") + ", preview=" + (status.exchange?.preview != null) + ", admitted entries=" + status.entries.length} />
          </Catch>
        </Try>
        <XMD.Repl.SidekickStatus as="chat" />
        <AssertEquals actual={chat.messages.length} expected={2} msg="The fixture's initialization and the review request" />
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
        <XMD.Repl.Sidekick.AwaitMessageHandled message={chat.messages.at(-1)} as="review" />
        <AssertStringIncludes actual={review.output} expected="Checkout review complete." />
        <Terminal.WaitForText text="[S] Checkout review complete." count={1} />
        <Terminal.WaitForText text="Round 1 · ✓ completed ›" as="settled" />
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
          <Terminal.WaitForText text="[S] Saved reply confirmed." count={1} />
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
          <Terminal.WaitForText text="New round draft" focused={true} />
          <Terminal.Type text={"Round draft &?="} />
          <Terminal.WaitForText text={"Round draft &?="} />
          <Terminal.Screenshot name={"exit-draft-saved-" + checkpoint} />
          <Terminal.WaitForText text="XMD REPL" row={0} as="details" />
          <Terminal.Click at={details} />
          <Terminal.WaitForText text="Exit REPL" as="exit" />
          <Terminal.Click at={exit} />
        </XMD.Repl>
        <AssertEquals actual={closed.exitCode} expected={0} />
        <AssertEquals actual={closed.location.split("?").slice(1)} expected={["draft=Round%20draft%20%26%3F%3D"]} />
        <XMD.Repl resume={closed.resume} sidekick-agent={agent} expectExit={branch.clean} as="afterRemoval">
          <Terminal.WaitForText text="Sidekick" row={2} />
          <Terminal.WaitForText text={"Round draft &?="} />
          <Terminal.WaitForText text="XMD REPL" row={0} as="details" />
          <Terminal.Click at={details} />
          <Terminal.WaitForText text={closed.location.split("/")[3]} />
          <Terminal.Key key="Escape" />
          <Terminal.WaitForText text="Exit REPL" present={false} />
          <Terminal.WaitForText text="[U] Check saved exchange." count={1} />
          <Terminal.WaitForText text="[S] Saved reply confirmed." count={1} />
          <Terminal.WaitForText text="[U]" count={1} />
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
          <Terminal.WaitForText text="[U]" count={1} />
          <Terminal.Screenshot name={"exit-draft-restored-" + checkpoint} />
          <Terminal.Key key="Backspace" />
          <If condition={branch.action === "clear"}>
            <Terminal.Key key="Ctrl+C" />
          </If>
          <If condition={branch.action === "send"}>
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="[S] Draft received." count={1} />
          </If>
          <Terminal.Region name="sidekick-composer">
            <Terminal.WaitForText text="Send sidekick a message" />
          </Terminal.Region>
          <If condition={branch.clean}>
            <Terminal.WaitForText text="XMD REPL" row={0} as="details" />
            <Terminal.Click at={details} />
            <Terminal.WaitForText text="Exit REPL" as="exit" />
            <Terminal.Click at={exit} />
          </If>
        </XMD.Repl>
        <If condition={branch.clean}>
          <AssertEquals actual={afterRemoval.exitCode} expected={0} />
          <AssertEquals actual={afterRemoval.location} expected={closed.location} />
        </If>
        <XMD.Repl resume={branch.clean ? afterRemoval.resume : closed.resume}>
          <Terminal.WaitForText text="Sidekick" row={2} />
          <Terminal.WaitForText text="XMD REPL" row={0} as="details" />
          <Terminal.Click at={details} />
          <Terminal.WaitForText text={closed.location.split("/")[3]} />
          <Terminal.Key key="Escape" />
          <Terminal.WaitForText text="Exit REPL" present={false} />
          <Repl.Sidekick.ReadComposer as="reopened" />
          <AssertEquals actual={reopened.rows.map(row => row.trim())} expected={["Send sidekick a message", "", ""]} msg={checkpoint} />
          <Terminal.WaitForText text="[U]" count={branch.action === "clear" ? 1 : 2} />
          <Terminal.WaitForText text="[S] Draft received." count={branch.action === "clear" ? 0 : 1} />
          <Terminal.Screenshot name={"exit-draft-removed-" + checkpoint} />
        </XMD.Repl>
      </Each>
    </XMD.Build>
  </TempDir>
</Test>

## Completed exchange on reopen

<Test name="Reopening a completed Sidekick exchange focuses the empty composer" timeout="90s">
  <Cwd as="checkout" />
  <File path="examples/repl-bench/fixtures/reopen-sidekick.cjs" as="peer" />
  <TempDir>
    <File path="agent.cjs">{peer}</File>
    <XMD.Build checkout={checkout}>
      <Each in={[
        {columns: 160, rows: 36, copies: 1, landing: "entries"},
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
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.Type text="Selected round." />
            <Terminal.Key key="Tab" />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="Submit" focused={true} />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="1 ✓" />
            <Repl.Focus.Message />
          </If>
          <Terminal.Type text="Check saved exchange." />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="[S] Saved reply confirmed." count={1} />
          <Terminal.WaitForText text="Stop" present={false} />
          <Terminal.Region name="sidekick-composer" focused={true}>
            <Terminal.WaitForText text="Send sidekick a message" />
          </Terminal.Region>
          <If condition={reason === "interrupted"}>
            <Terminal.Type text="Hold this exchange." />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="[U] Hold this" count={1} />
            <Terminal.WaitForText text="[U] Hold this exchange." />
            <Terminal.WaitForText text="Sidekick · working" />
            <Terminal.WaitForText text="Stop Sidekick" />
          </If>
          <If condition={reason === "saved-draft"}>
            <Terminal.Type text="Keep my draft" />
            <Terminal.Region name="sidekick-composer">
              <Terminal.WaitForText text="Keep my draft" />
            </Terminal.Region>
          </If>
          <Terminal.WaitForText text="XMD REPL" row={0} as="details" />
          <Terminal.Click at={details} />
          <Terminal.WaitForText text="Exit REPL" as="exit" />
          <Terminal.Click at={exit} />
        </XMD.Repl>
        <AssertEquals actual={closed.exitCode} expected={0} />
        <AssertEquals actual={closed.location.split("/").slice(4).join("/")} expected={reason === "selected-entry" ? "entries/entry-1" : "entries"} />
        <XMD.Repl resume={closed.resume}>
          <Terminal.WaitForText text="[S] Saved reply confirmed." count={1} />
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
      <Terminal.WaitForText text="Todo 1" row={2} as="todo" />
      <Terminal.Click at={todo} />
      <Terminal.WaitForText text="Todo 1" row={2} bold={true} />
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
      <Terminal.WaitForText text="Todo 1" row={2} bold={true} />
      <Terminal.WaitForText text="☐ Run the checkout tests" />
      <Terminal.Screenshot name="todo-composer-edited" />

      <Terminal.WaitForText text="Sidekick" row={2} as="sidekick" />
      <Terminal.Click at={sidekick} />
      <Terminal.WaitForText text="Sidekick" row={2} bold={true} />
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
      <Terminal.WaitForText text="Sessions" row={0} />
      <Terminal.Screenshot name="message-resize-narrow-before-input" />
      <Repl.Sidekick.ReadComposer as="narrow" />
      <AssertEquals actual={narrow.rows.map(row => row.trim())} expected={["Resize witness A.", "Resize witness B"]} />
      <AssertEquals actual={narrow.caret?.row} expected={narrow.top + 1} />
      <Terminal.WaitForText text="Sidekick" row={0} bold={true} />
      <Terminal.Key key="!" />
      <Terminal.Region name="sidekick-composer" focused={true}>
        <Terminal.WaitForText text="Resize witness B!" as="second" />
        <Terminal.WaitForText text="Resize witness A." row={second.row - 1} />
      </Terminal.Region>
      <Terminal.WaitForText text="No messages yet." />
      <Terminal.Screenshot name="message-resize-narrow-continued" />
      <Terminal.Resize columns={160} rows={36} />
      <Terminal.WaitForText text="Transcript" row={2} />
      <Terminal.Region name="sidekick-composer" focused={true}>
        <Terminal.WaitForText text="Resize witness B!" as="second" />
        <Terminal.WaitForText text="Resize witness A." row={second.row - 1} />
      </Terminal.Region>
      <Terminal.WaitForText text="No messages yet." />
      <Terminal.WaitForText text="[U]" present={false} />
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
        <Terminal.WaitForText text="[U] Check the tax first." as="firstWaiting" />
        <Terminal.WaitForText text="X" row={firstWaiting.row} />

        <All>
          <Spawn><XMD.Repl.SidekickPrompt text="Send results later." /></Spawn>
          <Spawn>
            <Terminal.WaitForText text="[C] Send results later." as="twoWaiting" />
            <Terminal.WaitForText text="X" row={twoWaiting.row} />
            <Terminal.WaitForText text="[U] Check the tax first." row={twoWaiting.row - 1} />
            <Terminal.WaitForText text="X" row={twoWaiting.row - 1} />
            <Terminal.Screenshot name="queue-06-waiting" />
            <File path="queue-release">release</File>
            <Terminal.WaitForText text="X" row={twoWaiting.row - 1} present={false} />

            <Each in={[[160, 36], [120, 30], [72, 20]]} let="size">
              <Terminal.Resize columns={size[0]} rows={size[1]} />
              <Repl.Focus.Message />
              <Terminal.WaitForText text="[C] Send results later." as="remaining" />
              <Terminal.WaitForText text="X" row={remaining.row} />
              <Terminal.WaitForText text="[U] Check the tax first." count={1} />
              <Terminal.WaitForText text="↳ Result sent to Sidekick with 1 waiting" as="receipt" />
              <Terminal.WaitForText text="↳ Started by Sidekick" row={receipt.row - 1} />
              <If condition={size[0] !== 72}>
                <Terminal.WaitForText text="[R] Round 1" as="round" />
                <AssertEquals actual={round.row < receipt.row} expected={true} />
              </If>
              <Terminal.WaitForText text="sent with Round 1 result" as="sent" />
              <AssertEquals actual={receipt.row < sent.row && sent.row < remaining.row} expected={true} />
              <Terminal.WaitForText text="Tax check first." present={false} />
              <Terminal.Screenshot name={"queue-06-combined-" + size[0]} />
            </Each>
            <Terminal.Resize columns={160} rows={36} />
            <XMD.Repl.SidekickStatus as="beforeAnswer" />
            <AssertEquals actual={beforeAnswer.canonical[0].completed.length} expected={2} />
            <File path="queue-answer.md">release</File>
            <Terminal.WaitForText text="[S] Tax check first." />
            <Terminal.WaitForText text="Client request received." />
            <Terminal.Screenshot name="queue-06-answered" />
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
        <Terminal.WaitForText text="Jump to latest" present={false} />
        <Terminal.Scroll at={savedMessage} delta={-1} />
        <Terminal.WaitForText text="Jump to latest" />
        <Terminal.WaitForText text="[C] Send results later." present={false} />
        <Terminal.WaitForText text="[U] Check the tax first. · sent with Round 1 result" count={1} />
        <Terminal.WaitForText text="[U] Check the tax first." as="linkedPerson" />
        <Terminal.WaitForText text="↳ Result sent to Sidekick with 1 waiting message" as="groupedReceipt" />
        <AssertEquals actual={linkedPerson.row > groupedReceipt.row} expected={true} />
        <Terminal.Screenshot name="queue-06-reopened" />
        <Terminal.Click at={linkedPerson} />
        <Terminal.WaitForText text="You · Message" />
        <Terminal.Key key="Escape" />
        <Terminal.WaitForText text="You · Message" present={false} />
        <Terminal.WaitForText text="↳ Result sent to Sidekick with 1 waiting message" as="savedReceipt" />
        <Terminal.Click at={savedReceipt} />
        <Terminal.WaitForText text="Entry entry-1 completed." />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>

<Test name="Uncertainty arriving after a newer message stays with the source Round" timeout="100s">
  <Cwd as="checkout" />
  <TempDir>
    <File path="queue-follow.md">{combinedRoundPeer}</File>
    <Cwd as="scratch" />
    <XMD.Build checkout={checkout}>
      <XMD.Repl sidekick-agent={scratch + "/queue-follow.md"} columns={160} rows={36} expectExit={true} as="closed">
        <Terminal.Type text="Start the held checkout round." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="[U] Start the held checkout round." />
        <XMD.Repl.SidekickStatus as="start" />
        <AssertEquals actual={start.messages.length} expected={2} msg="The fixture's initialization and the held checkout request" />
        <XMD.Repl.Entry entry={1} status="running" during={start.messages.at(-1)} timeout="90s" />
        <Terminal.WaitForText text="Queue gate held" />
        <Terminal.Type text="Check the tax first." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="[U] Check the tax first." />
        <File path="queue-release">release</File>
        <Terminal.WaitForText text="Check the tax first. · sent with Round 1 result" />
        <Terminal.WaitForText text="Feedback receipt unknown." present={false} />
        <Terminal.WaitForText text="Stop Sidekick" as="stop" />
        <Terminal.Click at={stop} />
        <Terminal.WaitForText text="Stop Sidekick" present={false} />
        <Terminal.WaitForText text="Feedback receipt unknown." count={1} />
        <Each in={[[160,36],[72,20]]} let="size">
          <Terminal.Resize columns={size[0]} rows={size[1]} />
          <Repl.Focus.Message />
          <Terminal.WaitForText text="Feedback receipt unknown." count={1} />
          <Terminal.WaitForText text="[R] Round 1 · ✓ completed" as="round" />
          <Terminal.WaitForText text="Feedback receipt unknown." at={{row:round.row+2,column:round.column+4}} />
          <Terminal.WaitForText text="[U] Check the tax first." at={{row:round.row+4,column:round.column}} />
          <Terminal.Screenshot name={"late-receipt-"+size[0]} />
        </Each>
        <Terminal.Key key="Ctrl+C" />
      </XMD.Repl>
      <XMD.Repl resume={closed.resume} columns={160} rows={36}>
        <Repl.Focus.Message />
        <Terminal.WaitForText text="[R] Round 1 · ✓ completed" as="round" />
        <Terminal.WaitForText text="Feedback receipt unknown." count={1} />
        <Terminal.WaitForText text="Feedback receipt unknown." at={{row:round.row+2,column:round.column+4}} />
        <Terminal.WaitForText text="[U] Check the tax first." at={{row:round.row+4,column:round.column}} />
        <Terminal.Screenshot name="late-receipt-reopened" />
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

  <Sleep duration="60s" />
  ````
</Let>

<Test name="Enqueue and remove waiting messages during one held Sidekick turn" timeout="90s">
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
        <Terminal.WaitForText text="Sidekick · working" />
        <Terminal.WaitForText text="Stop Sidekick" row={controls.row} as="stop" />
        <Terminal.WaitForText text="∞" row={controls.row} as="loop" />
        <Terminal.WaitForText text="Enqueue" row={controls.row} as="emptyEnqueue" />
        <AssertEquals actual={loop.column < emptyEnqueue.column && emptyEnqueue.column < stop.column} expected={true} />
        <Terminal.Screenshot name="queue-empty-working" />
        <Terminal.Key key="Enter" />
        <Terminal.Click at={emptyEnqueue} />
        <Terminal.Focus target="sidekick-composer" />
        <Repl.Sidekick.ReadComposer as="box" />
        <AssertEquals actual={controls.row + 2} expected={box.top} msg="The controls touch the message box from above" />
        <Terminal.WaitForText text="X" row={controls.row - 1} present={false} />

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
        <Terminal.WaitForText text="[U] Check the receipt." as="receipt" />
        <Terminal.WaitForText text="[U] Check the receipt." count={1} />
        <Terminal.WaitForText text="[U] Check the tax." count={1} />
        <AssertEquals actual={tax.row} expected={receipt.row + 1} />
        <AssertEquals actual={tax.row + 2} expected={controls.row} msg="One blank row separates the last waiting message from the controls" />
        <Terminal.Region name="sidekick-composer">
          <Terminal.WaitForText text="Send sidekick a message" />
        </Terminal.Region>

        <Terminal.WaitForText text="X" row={receipt.row} as="removeReceipt" />
        <Terminal.Click at={removeReceipt} />
        <Terminal.WaitForText text="[U] Check the receipt." present={false} />
        <Terminal.WaitForText text="[U] Check the tax." as="tax" />
        <Terminal.Screenshot name="queue-after-remove-first" />
        <AssertEquals actual={tax.row + 2} expected={controls.row} msg="One blank row separates the last waiting message from the controls" />

        <Terminal.WaitForText text="X" row={tax.row} as="removeTax" />
        <Terminal.Click at={removeTax} />
        <Terminal.Screenshot name="queue-after-remove-last" />
        <Terminal.WaitForText text="[U] Check the tax." present={false} />
        <Terminal.WaitForText text="[U] Hello World!" count={1} />
        <Terminal.WaitForText text="Sidekick · working" />
        <Terminal.WaitForText text="Stop Sidekick" row={controls.row} />
        <Terminal.WaitForText text="Enqueue" row={controls.row} />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>

<Cwd as="checkout" />
<Each in={[[160, 36, 5, 2, 1], [120, 30, 2, 3, 2], [72, 20, 1, 2, 5]]} let="size">
  <Test name={"Seven waiting messages show both queue edges at " + size[0] + " columns"} timeout="90s">
    <TempDir>
      <XMD.Build checkout={checkout}>
        <XMD.Repl columns={size[0]} rows={size[1]} sidekick-agent={checkout + "/examples/repl-bench/fixtures/repl-ui-queue.md"} waitTimeout="10s">
          <Terminal.Type text="Start the held checkout round." />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="1 ●" timeout="45s" />
          <If condition={size[0] === 72}>
            <Terminal.WaitForText text="Enqueue   Stop Sidekick" />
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

          The count of messages out of sight stands under the messages in view, and the queue moves by fewer rows than it shows.

          <Terminal.WaitForText text={"↓ " + (7 - size[2]) + " more"} as="cue" />
          <Let as="top" value={cue.row - size[2]} />
          <Terminal.WaitForText text="Queue witness 1" row={top} as="first" />
          <Terminal.WaitForText text="Send sidekick a message" as="composer" />
          <Terminal.WaitForText text="[R] Round 1 · ● running" as="conversation" />
          <AssertEquals actual={conversation.row < cue.row} expected={true} />
          <Each in={[1, 2, 3, 4, 5, 6, 7]} let="number">
            <If condition={number <= size[2]}>
              <Terminal.WaitForText text={"Queue witness " + number} row={top + number - 1} />
            </If>
            <If condition={number > size[2]}>
              <Terminal.WaitForText text={"Queue witness " + number} present={false} />
            </If>
          </Each>
          <Terminal.Screenshot name="queue-top" />
          <Terminal.WaitForText text="↑" row={cue.row} present={false} />
          <Terminal.Scroll at={first} delta={1} />
          <Terminal.WaitForText text="Queue witness 1" present={false} />
          <Terminal.Screenshot name="queue-first-wheel" />
          <Terminal.WaitForText text={"↑ " + (size[3] - 1) + " ↓ " + (8 - size[3] - size[2]) + " more"} row={cue.row} />
          <Each in={[1, 2, 3, 4, 5, 6, 7]} let="number">
            <If condition={number >= size[3] && number < size[3] + size[2]}>
              <Terminal.WaitForText text={"Queue witness " + number} row={top + number - size[3]} />
            </If>
            <If condition={number < size[3] || number >= size[3] + size[2]}>
              <Terminal.WaitForText text={"Queue witness " + number} present={false} />
            </If>
          </Each>
          <Terminal.Scroll at={first} delta={size[4]} />
          <Terminal.WaitForText text="Queue witness 7" row={cue.row - 1} />
          <Terminal.Screenshot name="queue-end" />
          <Terminal.WaitForText text={"↑ " + (7 - size[2]) + " more"} row={cue.row} />

          <Each in={[1, 2, 3, 4, 5, 6, 7]} let="number">
            <If condition={number <= 7 - size[2]}>
              <Terminal.WaitForText text={"Queue witness " + number} present={false} />
            </If>
            <If condition={number > 7 - size[2]}>
              <Terminal.WaitForText text={"Queue witness " + number} row={top + number - 8 + size[2]} />
            </If>
          </Each>
          <Terminal.WaitForText text="Send sidekick a message" row={composer.row} />
          <Terminal.WaitForText text="[R] Round 1 · ● running" row={conversation.row} />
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
            <Terminal.WaitForText text={"[U] " + mode.message} as="waiting" />
            <Terminal.WaitForText text="X" row={waiting.row} />
          </If>

          <Terminal.WaitForText text="∞" as="toggle" />
          <Terminal.WaitForText text="· Follow off, won’t continue" present={false} />
          <Terminal.Click at={toggle} />
          <Terminal.WaitForText text="Round 1 · ● running · Follow off, won’t continue" />
          <Terminal.Screenshot name={mode.name + "-running-off"} />

          <File path="queue-release">release</File>
          <Terminal.WaitForText text="Round 1 · ✓ completed ›" />
          <Terminal.WaitForText text="Round 1 completed · not sent, because Follow is off" />
          <Terminal.WaitForText text="[X]" present={false} />
          <If condition={mode.waiting}>
            <Terminal.WaitForText text={"[U] " + mode.message} />
          </If>
          <Terminal.Screenshot name={mode.name + "-completed"} />
          <Terminal.WaitForText text="+ New Round" as="newRound" />
          <Terminal.Click at={newRound} />
          <Terminal.WaitForText text="New round draft" />
          <Terminal.WaitForText text="Round 1 · ✓ completed ›" as="round" />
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
        <Terminal.WaitForText text="Round 1 · ✓ completed ›" />
        <Terminal.WaitForText text="Command stdout" as="stdout" />
        <Terminal.WaitForText text="Queue gate released" row={stdout.row + 2} />
        <File path="acknowledge-request">release</File>
        <Terminal.WaitForText text="[S] Ordinary request received." />
        <Terminal.WaitForText text="↳ Result sent to Sidekick" />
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

<Test name="A held Sidekick Round renders Follow on and the gold Follow-off suffix" timeout="90s">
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
            <Terminal.WaitForText text="+ New Round" as="round" />
            <Terminal.Click at={round} />
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.Click at={controls} />
            <Terminal.Type text={"```sh exec\nprintf '%s\\n' 'Independent Round running.'\nwhile [ ! -f round-release ]; do sleep 0.05; done\nprintf '%s\\n' 'Round finished.'\n```"} />
            <Terminal.WaitForText text="'Round finished.'" />
            <Terminal.WaitForText text="Discard" as="draft" />
            <Terminal.WaitForText text="Submit" row={draft.row} as="runRound" />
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
            <Terminal.WaitForText text="Stop Sidekick" row={controls.row} as="stop" />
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
            </If>
          </If>

          <Terminal.Screenshot name={mode + "-before-delivery"} />
          <File path="provider-records.json" as="before" />
          <AssertEquals actual={before} expected={'["Hold the active request."]'} />
          <If condition={mode === "resume"}>
            <Terminal.WaitForText text="● Round 1  " />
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
          <Terminal.WaitForText text="[S] Next message acknowledged." count={1} />
          <Terminal.WaitForText text="Send" row={controls.row} />
          <Terminal.WaitForText text="[Resume queue]" present={false} />
          <File path="provider-records.json" as="after" />
          <AssertEquals actual={after} expected={'["Hold the active request.","' + witness + '"]'} />
          <If condition={mode === "resume"}>
            <Terminal.WaitForText text="● Round 1  " />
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

## Detailed activity

<Test name="Detailed activity follows the component that entered" timeout="90s">
  <Cwd as="checkout" />
  <Let as="fixtures" value={checkout + "/examples/repl-bench/fixtures"} />
  <TempDir>
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={160} rows={36} scenario={fixtures + "/detailed-activity.md"} plugins={[fixtures + "/detailed-activity.ts"]}>
        <Terminal.WaitForText text="Sidekick" row={2} bold={true} as="chatTab" />
        <Terminal.WaitForText text="Activity" row={2} present={false} />
        <Repl.Focus.Message />
        <Terminal.Type text="First question." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="[U] First question." endOfLine={true} as="questionBefore" />
        <XMD.Repl.SidekickStatus as="first" />
        <AssertEquals actual={first.messages.length} expected={2} msg="The fixture's initialization and the first question" />
        <XMD.Repl.Sidekick.AwaitMessageHandled message={first.messages.at(-1)} />
        <Terminal.WaitForText text="│   [S] Earlier reply" endOfLine={true} as="earlierBefore" />
        <Terminal.WaitForText text="Stop" present={false} />
        <Repl.Focus.Message />
        <Terminal.Type text="Inspect active work: plain." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="[U] Inspect active work: plain." endOfLine={true} as="active" />
        <XMD.Repl.SidekickStatus as="chat" />
        <XMD.Repl.Entry entry={1} status="running" during={chat.messages.at(-1)} timeout="90s" />
        <Terminal.WaitForText text="Round 1 · ● running" as="work" />
        <AssertEquals actual={work.row > active.row && active.row > earlierBefore.row && earlierBefore.row > questionBefore.row && questionBefore.row > chatTab.row && work.column > chatTab.column} expected={true} />
        <Terminal.Region name="sidekick-composer">
          <Terminal.WaitForText text="Send sidekick a message" />
        </Terminal.Region>

        The activity line follows the active component under the running Round while the earlier exchange stays unchanged. The Session appears at its entry time.

        <Terminal.WaitForText text="Agent › Session · 0s" at={{row: work.row + 1, column: work.column}} endOfLine={true} />
        <File path="clock-1">advance</File>
        <Terminal.WaitForText text="Agent › Session · 1s" at={{row: work.row + 1, column: work.column}} endOfLine={true} />

        When the Prompt enters, the path extends to it and its timer starts at zero. The deepest active component supplies the elapsed time as the clock advances.

        <File path="prompt-enter">release</File>
        <Terminal.WaitForText text="Agent › Session › Prompt · 0s" endOfLine={true} />
        <Terminal.Screenshot name="activity-prompt-entry" />
        <File path="generic">release</File>
        <File path="clock-2">advance</File>
        <Terminal.WaitForText text="Agent › Session › Prompt · 1s" endOfLine={true} />
        <Terminal.WaitForText text="Agent › Session › Prompt › Shell" present={false} />
        <File path="clock-5">advance</File>
        <Terminal.WaitForText text="Agent › Session › Prompt · 4s" at={{row: work.row + 2, column: work.column}} endOfLine={true} as="beforeExit" />
        <Terminal.WaitForText text="Agent › Session › Prompt › Shell" present={false} />
        <Terminal.WaitForText text="[U] First question." at={questionBefore} endOfLine={true} />
        <Terminal.WaitForText text="│   [S] Earlier reply" at={earlierBefore} endOfLine={true} />
        <Terminal.Screenshot name="activity-before-prompt-exit" />

        When the Prompt exits, the same activity line returns to the still-active Session and includes the time spent in the Prompt.

        <File path="prompt-exit">release</File>
        <Terminal.WaitForText text="Agent › Session · 5s" at={beforeExit} endOfLine={true} />
        <Terminal.WaitForText text="Agent › Session › Prompt" present={false} />
        <Terminal.WaitForText text="[U] First question." at={questionBefore} endOfLine={true} />
        <Terminal.WaitForText text="│   [S] Earlier reply" at={earlierBefore} endOfLine={true} />
        <Terminal.Screenshot name="activity-after-prompt-exit" />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>

<Test name="Detailed activity identifies a Round shell" timeout="90s">
  <Cwd as="checkout" />
  <Let as="fixtures" value={checkout + "/examples/repl-bench/fixtures"} />
  <TempDir>
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={160} rows={36} scenario={fixtures + "/detailed-activity.md"} plugins={[fixtures + "/detailed-activity.ts"]}>
        <Terminal.WaitForText text="Sidekick" row={2} bold={true} as="chatTab" />
        <Terminal.WaitForText text="Activity" row={2} present={false} />
        <Repl.Focus.Message />
        <Terminal.Type text="First question." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="[U] First question." endOfLine={true} as="questionBefore" />
        <XMD.Repl.SidekickStatus as="first" />
        <AssertEquals actual={first.messages.length} expected={2} msg="The fixture's initialization and the first question" />
        <XMD.Repl.Sidekick.AwaitMessageHandled message={first.messages.at(-1)} />
        <Terminal.WaitForText text="│   [S] Earlier reply" endOfLine={true} as="earlierBefore" />
        <Terminal.WaitForText text="Stop" present={false} />
        <Repl.Focus.Message />
        <Terminal.Type text="Inspect active work: shell." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="[U] Inspect active work: shell." endOfLine={true} as="active" />
        <XMD.Repl.SidekickStatus as="chat" />
        <XMD.Repl.Entry entry={1} status="running" during={chat.messages.at(-1)} timeout="90s" />
        <Terminal.WaitForText text="Round 1 · ● running" as="work" />
        <AssertEquals actual={work.row > active.row && active.row > earlierBefore.row && earlierBefore.row > questionBefore.row && questionBefore.row > chatTab.row && work.column > chatTab.column} expected={true} />
        <Terminal.Region name="sidekick-composer">
          <Terminal.WaitForText text="Send sidekick a message" />
        </Terminal.Region>
        <Terminal.WaitForText text="Round · 0s" at={{row: work.row + 1, column: work.column}} endOfLine={true} />
        <File path="clock-1">advance</File>
        <Terminal.WaitForText text="Round · 1s" at={{row: work.row + 1, column: work.column}} endOfLine={true} />
        <File path="clock-2">advance</File>
        <Terminal.WaitForText text="Round · 2s" at={{row: work.row + 1, column: work.column}} endOfLine={true} />
        <File path="shell-enter">release</File>
        <Terminal.WaitForText text="Round › Shell · 0s" at={{row: work.row + 1, column: work.column}} endOfLine={true} />
        <Terminal.Resize columns={160} rows={160} />
        <Terminal.WaitForText text="Round 1" row={2} as="heading" />
        <Terminal.Click at={heading} />
        <File path="clock-5">advance</File>
        <Terminal.WaitForText text="Round › Shell · 3s" />

        In the single-surface Sidekick view, command, arguments and output stay out of the Round shell activity row.

        <Terminal.Resize columns={72} rows={30} />
        <Repl.Focus.Message />
        <Terminal.WaitForText text="Sidekick" row={0} bold={true} />
        <Terminal.WaitForText text="Round › Shell · 3s" endOfLine={true} as="narrowShell" />
        <Terminal.WaitForText text="COMMAND_WITNESS" row={narrowShell.row} present={false} />
        <Terminal.WaitForText text="ARGUMENT_WITNESS" row={narrowShell.row} present={false} />
        <Terminal.WaitForText text="OUTPUT_WITNESS" row={narrowShell.row} present={false} />
        <Terminal.Resize columns={160} rows={36} />
        <Terminal.WaitForText text="Sidekick" row={2} bold={true} />
        <Terminal.WaitForText text="[U] First question." at={questionBefore} endOfLine={true} />
        <Terminal.WaitForText text="│   [S] Earlier reply" at={earlierBefore} endOfLine={true} />
        <Terminal.WaitForText text={"│" + " ".repeat(work.column - earlierBefore.column - 1) + "Round › Shell · 3s"} at={{row: work.row + 1, column: earlierBefore.column}} endOfLine={true} />
        <Terminal.WaitForText text="Round › Shell · 3s" at={{row: work.row + 1, column: work.column}} endOfLine={true} as="line" />
        <Terminal.WaitForText text="↳ Started by Sidekick" row={line.row + 1} />
        <Terminal.WaitForText text="⠙ Sidekick · waiting for Round 1" at={{row: line.row + 2, column: work.column}} />
        <Terminal.WaitForText text="5s" row={line.row + 2} endOfLine={true} />
        <Terminal.Screenshot name="activity-round-shell" />

        The full Sidekick activity row holds only the Round shell label and elapsed time while the Round reading shows the command's stdout. When the shell exits, the same row returns to Round with its original elapsed time.

        <Terminal.WaitForText text="Command stdout" as="runningStdout" />
        <Terminal.WaitForText text="OUTPUT_WITNESS" row={runningStdout.row + 1} />
        <File path="shell-exit">release</File>
        <Terminal.WaitForText text="Round · 5s" at={line} endOfLine={true} />
        <Terminal.WaitForText text="Round › Shell" present={false} />
        <Terminal.WaitForText text="[U] First question." at={questionBefore} endOfLine={true} />
        <Terminal.WaitForText text="│   [S] Earlier reply" at={earlierBefore} endOfLine={true} />
        <Terminal.Screenshot name="activity-round-parent" />
        <Terminal.WaitForText text="Command stdout" as="stdout" />
        <Terminal.WaitForText text="OUTPUT_WITNESS" row={stdout.row + 1} />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>

<Test name="Detailed activity identifies an explicitly reported provider shell" timeout="90s">
  <Cwd as="checkout" />
  <Let as="fixtures" value={checkout + "/examples/repl-bench/fixtures"} />
  <TempDir>
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={160} rows={36} scenario={fixtures + "/detailed-activity.md"} plugins={[fixtures + "/detailed-activity.ts"]}>
        <Terminal.WaitForText text="Sidekick" row={2} bold={true} as="chatTab" />
        <Terminal.WaitForText text="Activity" row={2} present={false} />
        <Repl.Focus.Message />
        <Terminal.Type text="First question." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="[U] First question." endOfLine={true} as="questionBefore" />
        <XMD.Repl.SidekickStatus as="first" />
        <AssertEquals actual={first.messages.length} expected={2} msg="The fixture's initialization and the first question" />
        <XMD.Repl.Sidekick.AwaitMessageHandled message={first.messages.at(-1)} />
        <Terminal.WaitForText text="│   [S] Earlier reply" endOfLine={true} as="earlierBefore" />
        <Terminal.WaitForText text="Stop" present={false} />
        <Repl.Focus.Message />
        <Terminal.Type text="Inspect active work: multiline." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="[U] Inspect active work: multiline." endOfLine={true} as="active" />
        <XMD.Repl.SidekickStatus as="chat" />
        <XMD.Repl.Entry entry={1} status="running" during={chat.messages.at(-1)} timeout="90s" />
        <Terminal.WaitForText text="Round 1 · ● running" as="work" />
        <AssertEquals actual={work.row > active.row && active.row > earlierBefore.row && earlierBefore.row > questionBefore.row && questionBefore.row > chatTab.row && work.column > chatTab.column} expected={true} />
        <Terminal.Region name="sidekick-composer">
          <Terminal.WaitForText text="Send sidekick a message" />
        </Terminal.Region>

        The Agent and Session names appear in parentheses under the running Round while the earlier exchange stays unchanged.
        A line break in the Session name appears as a space, keeping the path on one line.

        <Terminal.WaitForText text="Agent (codex) › Session (review notes) · 0s" at={{row: work.row + 1, column: work.column}} endOfLine={true} />
        <File path="clock-1">advance</File>
        <Terminal.WaitForText text="Agent (codex) › Session (review notes) · 1s" at={{row: work.row + 1, column: work.column}} endOfLine={true} />

        When the Prompt enters, it extends the named path and starts its own timer at zero.

        <File path="prompt-enter">release</File>
        <Terminal.WaitForText text="Agent (codex) › Session (review notes) › Prompt · 0s" endOfLine={true} />
        <Terminal.Screenshot name="activity-prompt-entry" />

        Generic provider activity leaves the Prompt active as its timer advances.
        Only an explicit provider shell start adds Shell under that Prompt.

        <File path="generic">release</File>
        <File path="clock-2">advance</File>
        <Terminal.WaitForText text="Agent (codex) › Session (review notes) › Prompt · 1s" endOfLine={true} />
        <Terminal.WaitForText text="Agent (codex) › Session (review notes) › Prompt › Shell" present={false} />
        <File path="clock-5">advance</File>
        <Terminal.WaitForText text="Agent (codex) › Session (review notes) › Prompt · 4s" endOfLine={true} />
        <Terminal.WaitForText text="Agent (codex) › Session (review notes) › Prompt › Shell" present={false} />
        <Terminal.Screenshot name="activity-before-provider-shell" />
        <File path="provider-shell">release</File>
        <Terminal.WaitForText text="Agent (codex) › Session (review notes) › Prompt › Shell · 0s" endOfLine={true} />

        The Shell row shows its label and elapsed time at the end of the activity path. Command, arguments and output stay out of that row.

        <File path="clock-8">advance</File>
        <Terminal.WaitForText text="Agent (codex) › Session (review notes) › Prompt › Shell · 3s" at={{row: work.row + 2, column: work.column}} endOfLine={true} as="line" />
        <Terminal.WaitForText text={"│" + " ".repeat(work.column - earlierBefore.column - 1) + "Agent (codex) › Session (review notes) › Prompt › Shell · 3s"} at={{row: line.row, column: earlierBefore.column}} endOfLine={true} />
        <Terminal.WaitForText text="Sidekick" row={2} bold={true} />
        <Terminal.WaitForText text="[U] First question." at={questionBefore} endOfLine={true} />
        <Terminal.WaitForText text="│   [S] Earlier reply" at={earlierBefore} endOfLine={true} />
        <Terminal.Screenshot name="activity-provider-shell" />
        <Terminal.WaitForText text="COMMAND_WITNESS" row={line.row} present={false} />
        <Terminal.WaitForText text="ARGUMENT_WITNESS" row={line.row} present={false} />
        <Terminal.WaitForText text="OUTPUT_WITNESS" row={line.row} present={false} />

        When the Shell exits, the same line returns to Prompt from its original entry time. When the Prompt exits, that same line returns to Session from its original entry time.

        <File path="provider-exit">release</File>
        <Terminal.WaitForText text="Agent (codex) › Session (review notes) › Prompt · 7s" at={line} endOfLine={true} />
        <Terminal.WaitForText text="Agent (codex) › Session (review notes) › Prompt › Shell" present={false} />
        <Terminal.WaitForText text="[U] First question." at={questionBefore} endOfLine={true} />
        <Terminal.WaitForText text="│   [S] Earlier reply" at={earlierBefore} endOfLine={true} />
        <Terminal.Screenshot name="activity-before-prompt-exit" />
        <File path="prompt-exit">release</File>
        <Terminal.WaitForText text="Agent (codex) › Session (review notes) · 8s" at={line} endOfLine={true} />
        <Terminal.WaitForText text="Agent (codex) › Session (review notes) › Prompt" present={false} />
        <Terminal.WaitForText text="[U] First question." at={questionBefore} endOfLine={true} />
        <Terminal.WaitForText text="│   [S] Earlier reply" at={earlierBefore} endOfLine={true} />
        <Terminal.Screenshot name="activity-after-prompt-exit" />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>

<Test name="Detailed activity identifies a component executing in Sidekick’s own response" timeout="90s">
  <Cwd as="checkout" />
  <Let as="fixtures" value={checkout + "/examples/repl-bench/fixtures"} />
  <TempDir>
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={160} rows={36} scenario={fixtures + "/review-hold.md"} plugins={[fixtures + "/review-hold.ts"]}>
        <Terminal.WaitForText text="Sidekick" row={2} bold={true} />
        <Repl.Focus.Message />
        <Terminal.Type text="First question." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="[U] First question." endOfLine={true} as="questionBefore" />
        <XMD.Repl.SidekickStatus as="first" />
        <AssertEquals actual={first.messages.length} expected={2} msg="The fixture's initialization and the first question" />
        <XMD.Repl.Sidekick.AwaitMessageHandled message={first.messages.at(-1)} />
        <Terminal.WaitForText text="│   [S] Earlier reply" endOfLine={true} as="earlierBefore" />
        <Repl.Focus.Message />
        <Terminal.Type text="Review this now." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="[U] Review this now." as="active" />
        <Terminal.WaitForText text="(preview): Checking now" />

        ```sh exec
        while [ ! -f review-arriving ]; do sleep 0.02; done
        test "$(cat review-arriving)" = 0
        test ! -f review-entered.json
        ```

        <File path="clock-1">advance</File>

        ```sh exec
        while [ ! -s review-entered.json ]; do sleep 0.02; done
        ```

        <File path="review-entered.json" as="entry" />
        <AssertEquals actual={JSON.parse(entry)} expected={{entered: 1, rounds: 0}} />
        <File path="clock-3">advance</File>

        ```sh exec
        while [ ! -f at-3 ]; do sleep 0.02; done
        sleep 2
        ```

        <Terminal.Screenshot name="activity-response-held-at-3s" />
        <Terminal.WaitForText text="Sidekick" row={2} bold={true} />
        <Terminal.WaitForText text="[U] First question." at={questionBefore} endOfLine={true} />
        <Terminal.WaitForText text="│   [S] Earlier reply" at={earlierBefore} endOfLine={true} />
        <Terminal.WaitForText text="(preview): Checking now" as="comment" />
        <Terminal.WaitForText text="⠸ Sidekick · evaluating reply" as="working" />
        <Terminal.WaitForText text="3s" row={working.row} endOfLine={true} />
        <Terminal.WaitForText text="ReviewHold · " count={1} timeout="5s" />
        <Terminal.WaitForText text="ReviewHold · 2s" endOfLine={true} as="line" timeout="5s" />
        <Terminal.Region name="sidekick-composer">
          <Terminal.WaitForText text="Send sidekick a message" as="composer" />
          <AssertEquals actual={active.row < comment.row && active.row < working.row && working.row < composer.row && active.row < line.row && line.row < composer.row && line.column >= active.column} expected={true} />
        </Terminal.Region>
        <File path="review-release">release</File>
        <Terminal.WaitForText text="(preview): Checking now" present={false} />
        <Terminal.WaitForText text="│   [S] Checking now" endOfLine={true} />
        <Terminal.WaitForText text="ReviewHold · " present={false} />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>

## Correction of an unfinished answer

<Test name="Sidekick corrects an unfinished Output after submitting one entry" timeout="90s">
  <Cwd as="checkout" />
  <TempDir>
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={160} rows={36} sidekick-agent={checkout + "/examples/repl-bench/fixtures/repl-unclosed-output.md"}>
        <XMD.Repl.SidekickPrompt text="Run the fixture entry." as="exchange" />
        <AssertEquals actual={exchange.ending.outcome} expected="completed" />
        <AssertStringIncludes actual={exchange.output} expected="The check passed." />
        <Terminal.Resize columns={72} rows={24} />
        <Repl.Focus.Message />
        <Terminal.WaitForText text="[S] The check passed." count={1} />
        <XMD.Repl.SidekickStatus as="status" />
        <AssertEquals actual={status.entries.length} expected={1} />
        <XMD.Repl.Entry entry={1} as="byNumber" />
        <XMD.Repl.Entry status="completed" as="byStatus" />
        <AssertEquals actual={byNumber.status} expected="completed" />
        <AssertEquals actual={byStatus.entry} expected={1} />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>

## Correction of an answer without Output

<Test name="Sidekick resends a prose answer inside Output and runs a control alone" timeout="90s">
  <Cwd as="checkout" />
  <TempDir>
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={160} rows={36} sidekick-agent={checkout + "/examples/repl-bench/fixtures/repl-missing-output.md"}>
        <XMD.Repl.SidekickPrompt text="Did the rebase succeed?" as="answered" />
        <AssertEquals actual={answered.ending.outcome} expected="completed" />
        <Terminal.WaitForText text="program refused: the response has no" as="diagnostic" />
        <Terminal.WaitForText text="<Output> block, so its answer was not shown." row={diagnostic.row + 1} />
        <Terminal.WaitForText text="[S] The rebase succeeded." count={1} />
        <XMD.Repl.SidekickStatus as="corrected" />
        <AssertEquals actual={corrected.messages.length} expected={2} msg="The attachment's own setup and one question" />
        <Terminal.Screenshot name="missing-output-corrected" />

        <XMD.Repl.SidekickPrompt text="Read the bindings." as="read" />
        <AssertEquals actual={read.ending.outcome} expected="completed" />
        <Terminal.WaitForText text="[S] There are no bindings." count={1} />
        <Terminal.WaitForText text="program refused:" count={1} />
        <Terminal.WaitForText text="[S] The rebase succeeded." count={1} />
        <Terminal.Screenshot name="missing-output-control-alone" />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>

## Configure from the composer

<Test name="Configure anchors to the composer and returns focus after Close and Escape" timeout="90s">
  <Cwd as="checkout" />
  <File path="packages/cli/tests/fixtures/sidekick-config-peer.cjs" as="peer" />
  <XMD.Build checkout={checkout}>
    <TempDir>
      <File path="sidekick-config-peer.cjs">{peer}</File>
      <Let as="agent" value="node ./sidekick-config-peer.cjs" />
      <XMD.Repl columns={160} rows={36} sidekick-agent={agent}>
        <Terminal.Focus target="sidekick-composer" />
        <Terminal.Type text="Unsent draft" />
        <Terminal.WaitForText text="Unsent draft" />
        <Repl.Sidekick.ReadComposer as="composer" />
        <Terminal.WaitForText text="sidekick-config-peer.cjs" row={composer.top - 2} as="opener" />
        <Terminal.WaitForText text="∞" row={opener.row} as="loop" />
        <Terminal.WaitForText text="Send" row={opener.row} as="send" />
        <AssertEquals actual={opener.column < loop.column && loop.column < send.column} expected={true} />
        <Terminal.Click at={opener} />
        <Terminal.WaitForText text="Agent" focused={true} />
        <Terminal.WaitForText text="fixture-balanced" as="modelId" />
        <Terminal.WaitForText text="Agent" row={modelId.row - 2} as="agentLabel" />
        <Terminal.WaitForText text="Model" row={modelId.row} as="modelLabel" />
        <Terminal.WaitForText text="Balanced" row={modelLabel.row} as="firstModel" />
        <Terminal.WaitForText text="Fast" row={modelLabel.row + 1} as="secondModel" />
        <Terminal.WaitForText text="fixture-fast" at={{row:secondModel.row,column:modelId.column}} />
        <Terminal.WaitForText text={agent} row={agentLabel.row} as="agentValue" />
        <AssertEquals actual={agentLabel.column} expected={modelLabel.column} />
        <AssertEquals actual={agentValue.column} expected={firstModel.column - 1} msg="Agent text starts one cell inside the field beside the radio column" />
        <AssertEquals actual={firstModel.column} expected={secondModel.column} />
        <Terminal.WaitForText text="sidekick-config-peer.cjs" at={opener} />
        <Terminal.WaitForText text="Requested:" present={false} />
        <Terminal.WaitForText text="Verified:" present={false} />
        <Terminal.WaitForText text="Apply" row={opener.row - 2} as="apply" />
        <Terminal.WaitForText text="Close" row={apply.row} as="close" />
        <Terminal.WaitForText text="Refresh" row={apply.row} as="refresh" />
        <AssertEquals actual={refresh.column} expected={opener.column} />
        <AssertEquals actual={apply.column - close.column} expected={8} />
        <Terminal.Key key="Tab" />
        <Terminal.WaitForText text="Apply" focused={true} row={apply.row} />
        <Terminal.Key key="Tab" />
        <Terminal.WaitForText text="Close" focused={true} row={apply.row} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Refresh" present={false} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Refresh" />

        <Terminal.Resize columns={72} rows={20} />
        <Terminal.WaitForText text="Apply" as="narrowApply" />
        <Terminal.WaitForText text="sidekick-config-peer.cjs" row={narrowApply.row + 2} />
        <Terminal.WaitForText text="Unsent draft" row={narrowApply.row + 4} />
        <Terminal.Key key="Escape" />
        <Terminal.WaitForText text="Refresh" present={false} />
        <Terminal.Focus target="sidekick-composer" />
        <Each in={[2, 3, 4, 5, 6]} let="line">
          <Terminal.Key key="Ctrl+J" />
          <Terminal.Type text={"Draft " + line} />
        </Each>
        <Terminal.WaitForText text="Draft 6" />
        <Repl.Sidekick.ReadComposer as="grown" />
        <AssertEquals actual={grown.rows.length} expected={6} />
        <Terminal.WaitForText text="sidekick-config-peer.cjs" row={grown.top - 2} as="raised" />
        <Terminal.Click at={raised} />
        <Terminal.WaitForText text="Apply" row={raised.row - 2} />
        <Terminal.WaitForText text="Agent" />
        <Terminal.Screenshot name="configure-above-six-rows" />
        <Terminal.Key key="Escape" />
        <Terminal.WaitForText text="Refresh" present={false} />
        <Terminal.WaitForText text="Draft 6" />
      </XMD.Repl>
    </TempDir>
  </XMD.Build>
</Test>

<Test name="Configure keeps unapplied edits quiet and reports pending and confirmed settings" timeout="90s">
  <Cwd as="checkout" />
  <File path="packages/cli/tests/fixtures/sidekick-config-peer.cjs" as="peer" />
  <XMD.Build checkout={checkout}>
    <TempDir>
      <File path="sidekick-config-peer.cjs">{peer}</File>
      <Let as="agent" value="node ./sidekick-config-peer.cjs" />
      <File path="provider-mode">normal</File>
      <XMD.Repl columns={160} rows={36} sidekick-agent={agent}>
        <Terminal.WaitForText text="sidekick-config-peer.cjs" as="opener" />
        <Terminal.Click at={opener} />
        <Terminal.WaitForText text="Balanced" as="balanced" />
        <Terminal.Click at={balanced} />
        <Terminal.WaitForText text="Refresh" as="refresh" />
        <Terminal.Click at={refresh} />
        <Terminal.WaitForText text="Medium" as="medium" />
        <Terminal.Click at={medium} />
        <Terminal.WaitForText text="Pending:" present={false} />
        <Terminal.Key key="Tab" />
        <Terminal.WaitForText text="Apply" focused={true} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Balanced Medium" row={opener.row} as="applied" />
        <AssertEquals actual={applied.column} expected={opener.column} />
        <Terminal.WaitForText text="Refresh" present={false} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Pending: fixture-balanced · medium" count={1} />
        <Terminal.WaitForText text="Reading what this agent offers" present={false} />
        <Terminal.Key key="Escape" />
        <Terminal.WaitForText text="Refresh" present={false} />
        <Terminal.Focus target="sidekick-composer" />
        <Terminal.Type text="Confirm the selected settings." />
        <Terminal.WaitForText text="Send" row={applied.row} as="send" />
        <Terminal.Click at={send} />
        <Terminal.WaitForText text="Fixture confirmed." />
        <Terminal.WaitForText text="Send" row={applied.row} />
        <Terminal.Click at={applied} />
        <Terminal.WaitForText text="fixture-balanced" />
        <Terminal.WaitForText text="Pending:" present={false} />

        <Terminal.WaitForText text="Plain" as="plain" />
        <Terminal.Click at={plain} />
        <Terminal.Click at={refresh} />
        <Terminal.WaitForText text="fixture-plain" />
        <Terminal.WaitForText text="◉ Medium" present={false} />
        <Terminal.WaitForText text="Pending:" present={false} />
        <Terminal.Key key="Escape" />
        <Terminal.WaitForText text="Refresh" present={false} />
        <Terminal.WaitForText text="Balanced Medium" />
        <Terminal.Click at={applied} />
        <Terminal.WaitForText text="fixture-balanced" />
        <Terminal.WaitForText text="Agent" focused={true} />
        <Terminal.Key key="End" />
        <Terminal.Type text="-unlisted" />
        <Terminal.WaitForText text="-unlisted" />
        <Terminal.WaitForText text="fixture-balanced" present={false} />
        <Terminal.WaitForText text="Start new chat" />
        <Terminal.Key key="Tab" />
        <Terminal.Key key="Tab" />
        <Terminal.WaitForText text="Close" focused={true} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Refresh" present={false} />
        <Terminal.WaitForText text="Balanced Medium" />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="fixture-balanced" />
        <Terminal.WaitForText text="-unlisted" present={false} />
      </XMD.Repl>
    </TempDir>
  </XMD.Build>
</Test>

<Test name="Configure offers only the editable Agent field for a provider without models" timeout="90s">
  <Cwd as="checkout" />
  <File path="packages/cli/tests/fixtures/sidekick-config-peer.cjs" as="peer" />
  <XMD.Build checkout={checkout}>
    <TempDir>
      <File path="sidekick-config-peer.cjs">{peer}</File>
      <Let as="agent" value="node ./sidekick-config-peer.cjs" />
      <File path="provider-mode">no-models</File>
      <XMD.Repl columns={72} rows={20} sidekick-agent={agent}>
        <Terminal.WaitForText text="sidekick-config-peer.cjs" as="opener" />
        <Terminal.Click at={opener} />
        <Terminal.WaitForText text="Agent" focused={true} />
        <Terminal.WaitForText text="Reading what" present={false} />
        <Terminal.WaitForText text="Apply" as="apply" />
        <Terminal.WaitForText text="Model" bold={true} />
        <Terminal.WaitForText text="Effort" bold={true} />
        <Terminal.Click at={apply} />
        <Terminal.WaitForText text="Refresh" present={false} />
        <Terminal.WaitForText text="sidekick-config-peer.cjs" at={opener} />
      </XMD.Repl>
    </TempDir>
  </XMD.Build>
</Test>

<Test name="A provider refusal names the last confirmed settings only when known" timeout="90s">
  <Cwd as="checkout" />
  <File path="packages/cli/tests/fixtures/sidekick-config-peer.cjs" as="peer" />
  <XMD.Build checkout={checkout}>
    <Each in={[true, false]} let="prior">
      <TempDir>
        <File path="sidekick-config-peer.cjs">{peer}</File>
        <Let as="agent" value="node ./sidekick-config-peer.cjs" />
        <File path="provider-mode">normal</File>
        <XMD.Repl columns={160} rows={36} sidekick-agent={agent}>
          <Terminal.WaitForText text="sidekick-config-peer.cjs" as="opener" />
          <Terminal.Click at={opener} />
          <If condition={prior}>
            <Terminal.WaitForText text="Balanced" as="balanced" />
            <Terminal.Click at={balanced} />
            <Terminal.WaitForText text="Apply" as="initialApply" />
            <Terminal.Click at={initialApply} />
            <Terminal.WaitForText text="Refresh" present={false} />
            <Terminal.Focus target="sidekick-composer" />
            <Terminal.Type text="Establish a confirmed model." />
            <Terminal.WaitForText text="Send" row={opener.row} as="firstSend" />
            <Terminal.Click at={firstSend} />
            <Terminal.WaitForText text="Fixture confirmed." />
            <Terminal.WaitForText text="Send" row={opener.row} />
            <Terminal.Click at={opener} />
          </If>
          <Terminal.WaitForText text="Fast" as="fast" />
          <Terminal.Click at={fast} />
          <Terminal.WaitForText text="Refresh" as="refresh" />
          <Terminal.Click at={refresh} />
          <Terminal.WaitForText text="High" as="high" />
          <Terminal.WaitForText text="Low" row={high.row} as="low" />
          <Terminal.WaitForText text="Effort" row={high.row} as="effort" />
          <AssertEquals actual={effort.column < low.column && low.column < high.column} expected={true} />
          <Terminal.Click at={high} />
          <Terminal.WaitForText text="Apply" as="apply" />
          <Terminal.Click at={apply} />
          <Terminal.WaitForText text="Refresh" present={false} />
          <File path="provider-mode">refuse</File>
          <Terminal.Focus target="sidekick-composer" />
          <Terminal.Type text="Ask with a refused model." />
          <Terminal.WaitForText text="Send" row={opener.row} as="send" />
          <Terminal.Click at={send} />
          <Terminal.WaitForText text="did not apply the model" />
          <Terminal.WaitForText text="Send" row={opener.row} />
          <File path="provider-mode">normal</File>
          <Terminal.Click at={opener} />
          <Terminal.WaitForText text="did not apply the model" />
          <Terminal.WaitForText text="Last confirmed:" present={prior} />
          <Terminal.WaitForText text="Pending:" present={false} />
        </XMD.Repl>
      </TempDir>
    </Each>
  </XMD.Build>
</Test>

## Retry a failed request while other messages wait

### Retry before resuming the queue

<Test name="Retry sends the failed invoice before the held subtotal" timeout="90s">
  <Cwd as="checkout" />
  <TempDir>
    <Let as="invoice" value="Review the invoice." />
    <Let as="subtotal" value="Check the subtotal." />
    <Let as="recovery" value={"\n\nCurrent TODO checklist (fresh recovery state):\n[]"} />
    <XMD.Build checkout={checkout}>
      <ReplBench.SidekickProvider.Record>
        <XMD.Repl columns={160} rows={36} waitTimeout="12s" sidekick-agent="bench-session-peer">
          <Terminal.Type text={invoice} />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Sidekick · working" />
          <Terminal.Type text={subtotal} />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text={"[U] " + subtotal} />
          <Loop max={200}>
            <ReplBench.SidekickProvider.Requests method="session/prompt" as="held" />
            <If condition={held.length > 0}><Break /></If>
            <Sleep duration="50ms" />
          </Loop>
          <ReplBench.SidekickProvider.Requests method="session/prompt" as="held" />
          <AssertEquals actual={held.map(m => [m.payload, m.status])} expected={[[invoice, "pending"]]} />
          <Let as="session" value={held[0].session} />
          <AssertEquals actual={typeof session === "string" && session.length > 0} expected={true} />
          <ReplBench.SidekickProvider.Requests method="session/prompt" as="again" />
          <AssertEquals actual={again} expected={held} />
          <File path="invoice-outcome.md">fail</File>
          <Terminal.WaitForText text="Click X or press Esc" />
          <Terminal.WaitForText text="Sidekick · working" present={false} />
          <Terminal.WaitForText text="Held · Sidekick reply failed" />
          <Terminal.WaitForText text="[Resume queue]" />
          <Terminal.WaitForText text={"[U] " + subtotal} />
          <Terminal.Screenshot name="failure-notification-retry" />

          <ReplBench.SidekickProvider.Requests method="session/prompt" as="failedTurns" />
          <AssertEquals actual={failedTurns.map(turn => turn.payload)} expected={[invoice]} />
          <AssertEquals actual={failedTurns.map(turn => turn.status)} expected={["failed"]} />
          <AssertEquals actual={failedTurns.map(m => m.session)} expected={[session]} />

          <File path="invoice-outcome.md">recover</File>
          <Terminal.WaitForText text="Retry   Click X or press Esc" as="noticeRetry" />
          <Terminal.Click at={{row: noticeRetry.row, column: noticeRetry.column + 2}} />
          <Terminal.WaitForText text="[S] Invoice acknowledged." />

          <Terminal.WaitForText text="Sidekick · working" present={false} />
          <Terminal.WaitForText text="Held · Sidekick reply failed" />
          <Terminal.WaitForText text="[Resume queue]" />
          <Terminal.WaitForText text={"[U] " + subtotal} />
          <Terminal.Screenshot name="retried-held" />

          <ReplBench.SidekickProvider.Requests as="requests" />
          <AssertEquals actual={requests.map(r => r.method)} expected={["session/new", "session/prompt", "session/load", "session/prompt"]} />
          <ReplBench.SidekickProvider.Requests method="session/prompt" as="retriedTurns" />
          <AssertEquals actual={retriedTurns.map(turn => turn.payload)} expected={[invoice, invoice + recovery]} />
          <AssertEquals actual={retriedTurns.map(turn => turn.status)} expected={["failed", "completed"]} />
          <AssertEquals actual={retriedTurns.every(turn => turn.session === session)} expected={true} />
          <AssertEquals actual={retriedTurns.slice(1).map(turn => turn.answer)} expected={["<Output>Invoice acknowledged.</Output>"]} />

          <Terminal.WaitForText text="[Resume queue]" as="resume" />
          <Terminal.Click at={resume} />
          <Terminal.WaitForText text="[S] Subtotal acknowledged." />

          <Terminal.WaitForText text="Sidekick · working" present={false} />
          <Terminal.WaitForText text="Held · Sidekick reply failed" present={false} />
          <Terminal.WaitForText text="[Resume queue]" present={false} />
          <Terminal.Screenshot name="resumed" />

          <ReplBench.SidekickProvider.Requests method="session/prompt" as="resumedTurns" />
          <AssertEquals actual={resumedTurns.map(turn => turn.payload)} expected={[invoice, invoice + recovery, subtotal]} />
          <AssertEquals actual={resumedTurns.map(turn => turn.status)} expected={["failed", "completed", "completed"]} />
          <AssertEquals actual={resumedTurns.every(turn => turn.session === session)} expected={true} />
          <AssertEquals actual={resumedTurns.slice(1).map(turn => turn.answer)} expected={["<Output>Invoice acknowledged.</Output>", "<Output>Subtotal acknowledged.</Output>"]} />
        </XMD.Repl>
      </ReplBench.SidekickProvider.Record>
    </XMD.Build>
  </TempDir>
</Test>

### Withdraw the last queued message before retrying

<Test name="Withdrawing the last queued message leaves the original invoice retryable after shipping" timeout="90s">
  <Cwd as="checkout" />
  <TempDir>
    <Let as="invoice" value="Review the invoice." />
    <Let as="subtotal" value="Check the subtotal." />
    <Let as="shipping" value="What is the shipping date?" />
    <Let as="recovery" value={"\n\nCurrent TODO checklist (fresh recovery state):\n[]"} />
    <XMD.Build checkout={checkout}>
      <ReplBench.SidekickProvider.Record>
        <XMD.Repl columns={160} rows={36} waitTimeout="12s" sidekick-agent="bench-session-peer">
          <Terminal.Type text={invoice} />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Sidekick · working" />
          <Terminal.Type text={subtotal} />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text={"[U] " + subtotal} />
          <Loop max={200}>
            <ReplBench.SidekickProvider.Requests method="session/prompt" as="held" />
            <If condition={held.length > 0}><Break /></If>
            <Sleep duration="50ms" />
          </Loop>
          <ReplBench.SidekickProvider.Requests method="session/prompt" as="held" />
          <AssertEquals actual={held.map(m => [m.payload, m.status])} expected={[[invoice, "pending"]]} />
          <Let as="session" value={held[0].session} />
          <AssertEquals actual={typeof session === "string" && session.length > 0} expected={true} />
          <ReplBench.SidekickProvider.Requests method="session/prompt" as="again" />
          <AssertEquals actual={again} expected={held} />
          <File path="invoice-outcome.md">fail</File>
          <Terminal.WaitForText text="Click X or press Esc" />
          <Terminal.WaitForText text="Sidekick · working" present={false} />
          <Terminal.WaitForText text="Held · Sidekick reply failed" />
          <Terminal.WaitForText text="[Resume queue]" />
          <Terminal.WaitForText text={"[U] " + subtotal} />
          <Terminal.Screenshot name="failed" />

          <ReplBench.SidekickProvider.Requests method="session/prompt" as="failedTurns" />
          <AssertEquals actual={failedTurns.map(turn => turn.payload)} expected={[invoice]} />
          <AssertEquals actual={failedTurns.map(turn => turn.status)} expected={["failed"]} />
          <AssertEquals actual={failedTurns.map(m => m.session)} expected={[session]} />

          <Terminal.WaitForText text={"[U] " + subtotal} as="waiting" />
          <Terminal.WaitForText text="X" row={waiting.row} as="remove" />
          <Terminal.Click at={remove} />
          <Terminal.WaitForText text={"[U] " + subtotal} present={false} />
          <Terminal.Key key="Escape" />
          <Terminal.WaitForText text="dismissed" />
          <Terminal.WaitForText text="Click X or press Esc" present={false} />

          <Terminal.WaitForText text="Sidekick · working" present={false} />
          <Terminal.WaitForText text="Held · Sidekick reply failed" present={false} />
          <Terminal.WaitForText text="[Resume queue]" present={false} />
          <Terminal.WaitForText text={"[U] " + subtotal} present={false} />
          <Terminal.Screenshot name="removed" />

          <ReplBench.SidekickProvider.Requests method="session/prompt" as="removedTurns" />
          <AssertEquals actual={removedTurns.map(turn => turn.payload)} expected={[invoice]} />
          <AssertEquals actual={removedTurns.map(turn => turn.status)} expected={["failed"]} />
          <AssertEquals actual={removedTurns.every(turn => turn.session === session)} expected={true} />

          <File path="invoice-outcome.md">recover</File>
          <Terminal.WaitForText text="Send sidekick a message" as="input" />
          <Terminal.Click at={input} />
          <Terminal.Type text={shipping} />
          <Terminal.WaitForText text="∞" as="controls" />
          <Terminal.WaitForText text="Send" row={controls.row} as="send" />
          <Terminal.Click at={send} />
          <Terminal.WaitForText text="[S] Shipping acknowledged." />

          <Terminal.WaitForText text="Sidekick · working" present={false} />
          <Terminal.WaitForText text="Held · Sidekick reply failed" present={false} />
          <Terminal.WaitForText text="[Resume queue]" present={false} />
          <Terminal.WaitForText text={"[U] " + subtotal} present={false} />
          <Terminal.WaitForText text="(unfinished): Invoice provider failure." as="failedReply" />
          <Terminal.WaitForText text={"[U] " + invoice} row={failedReply.row - 2} />
          <Terminal.WaitForText text=" Retry " row={failedReply.row + 1} as="retry" />
          <Terminal.Screenshot name="failed-entry-after-shipping" />

          <ReplBench.SidekickProvider.Requests method="session/prompt" as="shippedTurns" />
          <AssertEquals actual={shippedTurns.map(turn => turn.payload)} expected={[invoice, shipping + recovery]} />
          <AssertEquals actual={shippedTurns.map(turn => turn.status)} expected={["failed", "completed"]} />
          <AssertEquals actual={shippedTurns.every(turn => turn.session === session)} expected={true} />
          <AssertEquals actual={shippedTurns.slice(1).map(turn => turn.answer)} expected={["<Output>Shipping acknowledged.</Output>"]} />

          <Terminal.Click at={{row: retry.row, column: retry.column + " Retry".length}} />
          <Terminal.WaitForText text="[S] Invoice acknowledged." />

          <Terminal.WaitForText text="Sidekick · working" present={false} />
          <Terminal.WaitForText text="Held · Sidekick reply failed" present={false} />
          <Terminal.WaitForText text="[Resume queue]" present={false} />
          <Terminal.WaitForText text={"[U] " + subtotal} present={false} />
          <Terminal.Screenshot name="retried-late" />

          <ReplBench.SidekickProvider.Requests as="requests" />
          <AssertEquals actual={requests.map(r => r.method)} expected={["session/new", "session/prompt", "session/load", "session/prompt", "session/load", "session/prompt"]} />
          <ReplBench.SidekickProvider.Requests method="session/prompt" as="retriedTurns" />
          <AssertEquals actual={retriedTurns.map(turn => turn.payload)} expected={[invoice, shipping + recovery, invoice]} />
          <AssertEquals actual={retriedTurns.map(turn => turn.status)} expected={["failed", "completed", "completed"]} />
          <AssertEquals actual={retriedTurns.every(turn => turn.session === session)} expected={true} />
          <AssertEquals actual={retriedTurns.slice(1).map(turn => turn.answer)} expected={["<Output>Shipping acknowledged.</Output>", "<Output>Invoice acknowledged.</Output>"]} />
        </XMD.Repl>
      </ReplBench.SidekickProvider.Record>
    </XMD.Build>
  </TempDir>
</Test>

## Local queue on reopen

<Cwd as="checkout" />
<Each in={["resume", "remove"]} let="choice">
  <Test name={"Reopen locally queued messages paused (" + choice + ")"} timeout="120s">
    <TempDir>
      <XMD.Build checkout={checkout}>
        <ReplBench.SidekickProvider.Record>
          <XMD.Repl sidekick-agent="bench-session-peer" columns={160} rows={36} expectExit={true} as="closed">
            <XMD.Repl.Sidekick.Messages as="empty" />
            <AssertEquals actual={empty} expected={[]} />
            <Terminal.Type text="Hello World!" />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="Sidekick · working" />
            <Loop max={200}>
              <ReplBench.SidekickProvider.Requests method="session/prompt" as="seen" />
              <If condition={seen.length > 0}><Break /></If>
              <Sleep duration="50ms" />
            </Loop>
            <ReplBench.SidekickProvider.Requests method="session/prompt" as="held" />
            <AssertEquals actual={held.map(m => [m.payload, m.status, m.answer])} expected={[["Hello World!", "pending", null]]} />
            <Let as="session" value={held[0].session} />
            <AssertEquals actual={typeof session === "string" && session.length > 0} expected={true} />
            <File path="first-session">{session}</File>
            <Each in={["Receipt alpha.", "Tax beta."]} let="question">
              <Terminal.Type text={question} />
              <Terminal.Key key="Enter" />
              <Terminal.WaitForText text={"[U] " + question} />
            </Each>
            <Terminal.WaitForText text="[U] Receipt alpha." as="first" />
            <Terminal.WaitForText text="[U] Tax beta." row={first.row + 1} />
            <Terminal.Type text="Draft gamma." />
            <Terminal.Region name="sidekick-composer"><Terminal.WaitForText text="Draft gamma." /></Terminal.Region>
            <Terminal.WaitForText text="Sidekick · working" />
            <Terminal.WaitForText text="X" row={first.row} />
            <Terminal.WaitForText text="X" row={first.row + 1} />
            <Terminal.WaitForText text="Enqueue" row={first.row + 3} />
            <Terminal.WaitForText text="Exit saves local waiting messages." present={false} />
            <Terminal.WaitForText text="Held · Saved on Exit" present={false} />
            <Terminal.Screenshot name={"queue-" + choice + "-before-exit"} />
            <XMD.Repl.Sidekick.Messages as="preExit" />
            <AssertEquals actual={preExit} expected={["Hello World!"]} />
            <Terminal.WaitForText text="XMD REPL" row={0} as="details" />
            <Terminal.Click at={details} />
            <Terminal.WaitForText text="Exit REPL" as="exit" />
            <Terminal.Click at={exit} />
          </XMD.Repl>
          <AssertEquals actual={closed.exitCode} expected={0} />
          <Let as="questions" value={choice === "resume" ? ["Receipt alpha.", "Tax beta."] : ["Fresh delta."]} />
          <XMD.Repl resume={closed.resume} sidekick-agent="bench-session-peer" waitTimeout="5s" expectExit={true} as="reopened">
            <XMD.Repl.Sidekick.Messages as="atRestore" />
            <AssertEquals actual={atRestore} expected={["Hello World!"]} />
            <Terminal.WaitForText text="XMD REPL" row={0} as="details" />
            <Terminal.Click at={details} />
            <Terminal.WaitForText text={closed.location.split("/")[3]} />
            <Terminal.Key key="Escape" />
            <Terminal.WaitForText text="Exit REPL" present={false} />
            <Terminal.WaitForText text="Sidekick" row={2} />
            <Terminal.Region name="sidekick-composer"><Terminal.WaitForText text="Draft gamma." /></Terminal.Region>
            <Terminal.WaitForText text="[U] Receipt alpha." as="first" />
            <Terminal.WaitForText text="[U] Tax beta." row={first.row + 1} />
            <Terminal.WaitForText text="X" row={first.row} />
            <Terminal.WaitForText text="X" row={first.row + 1} />
            <Terminal.WaitForText text="[Resume queue]" row={first.row + 3} as="resume" />
            <Terminal.WaitForText text="Exit saves local waiting messages." present={false} />
            <Terminal.WaitForText text="Held · Saved on Exit" present={false} />
            <Terminal.Screenshot name={"queue-" + choice + "-reopened"} />
            <File path="first-session" as="providerSession" />
            <ReplBench.SidekickProvider.Requests method="session/prompt" as="initialCalls" />
            <AssertEquals actual={initialCalls.map(m => [m.session, m.payload, m.answer])} expected={[[providerSession, "Hello World!", null]]} />
            <Terminal.WaitForText text="Draft gamma." as="input" />
            <Terminal.Click at={input} />
            <Terminal.Key key="End" />
            <Terminal.Type text="!" />
            <Terminal.Region name="sidekick-composer"><Terminal.WaitForText text="Draft gamma.!" /></Terminal.Region>
            <If condition={choice === "resume"}>
              <Terminal.Click at={resume} />
              <Terminal.WaitForText text="Received Tax beta." />
              <Terminal.Region name="sidekick-composer"><Terminal.WaitForText text="Draft gamma.!" /></Terminal.Region>
            </If>
            <If condition={choice === "remove"}>
              <Each in={["Receipt alpha.", "Tax beta."]} let="question">
                <Terminal.WaitForText text={"[U] " + question} as="item" />
                <Terminal.WaitForText text="X" row={item.row} as="remove" />
                <Terminal.Click at={remove} />
                <Terminal.WaitForText text={"[U] " + question} present={false} />
              </Each>
              <Terminal.WaitForText text="[Resume queue]" present={false} />
              <Terminal.WaitForText text="Draft gamma.!" as="draft" />
              <Terminal.Click at={draft} />
              <Terminal.Key key="Ctrl+C" />
              <Terminal.Type text="Fresh delta." />
              <Terminal.Key key="Enter" />
              <Terminal.WaitForText text="Received Fresh delta." />
            </If>
            <Terminal.WaitForText text="Sidekick · working" present={false} />
            <Terminal.Screenshot name={"queue-" + choice + "-settled"} />
            <ReplBench.SidekickProvider.Requests method="session/prompt" as="settledCalls" />
            <AssertEquals actual={settledCalls.slice(0, 1)} expected={initialCalls} />
            <AssertEquals actual={settledCalls.slice(1).map(m => [m.session, m.payload, m.status, m.answer])} expected={questions.map(q => [providerSession, q, "completed", "<Output>Received " + q + "</Output>"])} />
            <XMD.Repl.Sidekick.Messages as="settledMessages" />
            <AssertEquals actual={settledMessages} expected={["Hello World!", ...questions]} />
            <Terminal.WaitForText text="XMD REPL" row={0} as="details" />
            <Terminal.Click at={details} />
            <Terminal.WaitForText text="Exit REPL" as="exit" />
            <Terminal.Click at={exit} />
          </XMD.Repl>
          <AssertEquals actual={reopened.exitCode} expected={0} />
          <XMD.Repl resume={reopened.resume} sidekick-agent="bench-session-peer" waitTimeout="5s" expectExit={true} as="checked">
            <XMD.Repl.Sidekick.Messages as="retained" />
            <ReplBench.SidekickProvider.Requests method="session/prompt" as="afterThirdLaunch" />
            <AssertEquals actual={afterThirdLaunch.map(m => m.payload)} expected={["Hello World!", ...questions]} />
            <AssertEquals actual={retained} expected={["Hello World!", ...questions]} />
            <Terminal.WaitForText text="Sidekick" row={2} />
            <Terminal.WaitForText text="[Resume queue]" present={false} />
            <Terminal.WaitForText text="XMD REPL" row={0} as="details" />
            <Terminal.Click at={details} />
            <Terminal.WaitForText text="Exit REPL" as="exit" />
            <Terminal.Click at={exit} />
          </XMD.Repl>
          <AssertEquals actual={checked.exitCode} expected={0} />
        </ReplBench.SidekickProvider.Record>
      </XMD.Build>
    </TempDir>
  </Test>
</Each>

## Pending Sidekick message

The ACP peer holds the response before its first chunk. Both send paths clear
the sent draft and show one pending message, with a spinner and elapsed time.

<Each in={["Enter", "click"]} let="method">
  <Test name={"Sidekick pending status after " + method} timeout="90s">
    <Cwd as="checkout" />
    <File path="examples/repl-bench/fixtures/live-sidekick.cjs" as="peer" />
    <TempDir>
      <File path="agent.cjs">{peer}</File>
      <XMD.Build checkout={checkout}>
        <XMD.Repl columns={160} rows={36} sidekick-agent="node ./agent.cjs">
          <Terminal.WaitForText text="Sidekick" row={2} as="pane" />
          <Terminal.WaitForText text="∞" as="controls" />
          <Terminal.Type text="Hold the active reply." />
          <If condition={method === "Enter"}>
            <Terminal.Key key="Enter" />
            <Else>
              <Terminal.WaitForText text="Send" row={controls.row} as="send" />
              <Terminal.Click at={send} />
            </Else>
          </If>
          <Terminal.WaitForText text="[S] ⠋ Sidekick · working" as="pending" />
          <Terminal.WaitForText text="0s" row={pending.row} endOfLine={true} />
          <Terminal.Screenshot name={"pending-" + method + "-first-frame"} />
          <AssertEquals actual={pending.column >= pane.column} expected={true} />
          <Terminal.WaitForText text="[S]" count={1} />
          <Terminal.WaitForText text="working" row={pane.row} present={false} />
          <Terminal.Region name="sidekick-composer">
            <Terminal.WaitForText text="Hold the active reply." present={false} />
          </Terminal.Region>
          <Repl.Focus.Message />
          <Terminal.Type text="Keep this draft." />
          <Terminal.WaitForText text="[S] ⠙ Sidekick · working" at={pending} />
          <Terminal.WaitForText text="1s" row={pending.row} endOfLine={true} />
          <Terminal.WaitForText text="[S]" count={1} />
          <Terminal.Screenshot name={"pending-" + method + "-elapsed"} />
          <If condition={method === "Enter"}>
            <Terminal.WaitForText text="Stop Sidekick" row={controls.row} as="stop" />
            <Terminal.Click at={stop} />
            <Else>
              <File path="live-fail">release</File>
              <Terminal.WaitForText text="× Sidekick reply failed" />
              <Terminal.Key key="Escape" />
            </Else>
          </If>
          <Terminal.WaitForText text="Send" row={controls.row} />
          <Terminal.WaitForText text="Sidekick · working" present={false} />
          <Terminal.Region name="sidekick-composer">
            <Terminal.WaitForText text="Keep this draft." />
          </Terminal.Region>
          <Terminal.Screenshot name={"pending-" + method + "-settled"} />
        </XMD.Repl>
      </XMD.Build>
    </TempDir>
  </Test>
</Each>

## Return to the latest live reply

<Test name="Jump from an older Sidekick row and follow the next live update" timeout="90s">
  <Cwd as="checkout" />
  <File path="examples/repl-bench/fixtures/live-sidekick.cjs" as="peer" />
  <TempDir>
    <File path="agent.cjs">{peer}</File>
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={160} rows={36} sidekick-agent="node ./agent.cjs">
        <Terminal.Type text="Read the live log." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Log row 39" as="tail" />
        <Terminal.WaitForText text="Sidekick" row={2} as="pane" />
        <AssertEquals actual={tail.column >= pane.column} expected={true} />
        <Terminal.WaitForText text="Jump to latest" present={false} />
        <Terminal.Scroll at={tail} pattern="uuuu" />
        <Terminal.WaitForText text="Log row 39" present={false} />
        <Terminal.WaitForText text="Log row 19" as="older" />
        <Terminal.WaitForText text="Jump to latest" as="jump" />
        <Terminal.WaitForText text="── Jump to latest ↓ ──" row={jump.row} endOfLine={true} />
        <Terminal.WaitForText text="∞" as="controls" />
        <Repl.Sidekick.ReadComposer as="box" />
        <AssertEquals actual={jump.row + 1} expected={controls.row} msg="Jump to latest sits in the divider directly above the controls" />
        <AssertEquals actual={controls.row + 2} expected={box.top} />
        <Terminal.Screenshot name="jump-older" />
        <File path="live-next">release</File>
        ```sh exec
        for attempt in $(seq 1 100); do test -s live-next-sent && break; sleep 0.05; done
        test -s live-next-sent
        sleep 0.10
        ```
        <Terminal.WaitForText text="Log row 19" at={older} />
        <Terminal.Screenshot name="jump-arrival" />
        <Terminal.Click at={jump} />
        <Terminal.WaitForText text="Log row 59" as="latest" />
        <AssertEquals actual={latest.column >= pane.column} expected={true} />
        <Terminal.WaitForText text="Jump to latest" present={false} />
        <Terminal.Screenshot name="jump-returned" />
        <File path="live-finish">release</File>
        <Terminal.WaitForText text="Log row 60" />
        <Terminal.WaitForText text="Enqueue" row={controls.row} />
        <Terminal.WaitForText text="Jump to latest" present={false} />
        <Terminal.Screenshot name="jump-following" />
        <File path="live-complete">release</File>
        <Terminal.WaitForText text="Send" row={controls.row} />
        <Terminal.WaitForText text="Jump to latest" present={false} />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>

## A completed Round’s Source and Output

<Test name="Read the parcel manifest one row below the Round tabs" timeout="90s">
  <Let as="parcel" select="code">
    ````xmd
    <If condition={false}>
    <Agent name="codex">
    <Session name="review-the-packing-slip-and-check-every-item-against-the-dispatch-manifest-before-collection">
    <Prompt throwOnError={true}>Review the parcel.</Prompt>
    </Session>
    </Agent>
    </If>
    <Output>
    # Parcel manifest
    A17 ready for pickup.

    - Keep the blue ribbon.

    | Parcel | Status |
    | ------ | ------ |
    | A17    | Ready  |

    [Depot](https://example.test/depot)

    ```text
    first parcel

    second parcel
    ```
    </Output>
    ````
  </Let>

  <Each in={[{columns:160, rows:36, left:39, width:49}, {columns:72, rows:20, left:2, width:68}]} let="size">
    <TempDir>
      <Terminal columns={size.columns} rows={size.rows}>
        <XMD.Repl waitTimeout="10s" expectExit={true} as="saved">
          Submit the unindented packing instructions. The recorded manifest starts two rows below the tabs, under the open tab's line, with one blank row between its heading and body.

          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={parcel} />
          <Terminal.WaitForText text="Submit" as="submit" />
          <Terminal.Click at={submit} />
          <Terminal.WaitForText text="1 ✓" />
          <Terminal.WaitForText text="Source" as="tab" />
          <Terminal.WaitForText text="Output" at={{row:tab.row,column:tab.column+10}} />
          <Terminal.WaitForText text="━━━━━━" row={tab.row+1} />
          <Terminal.WaitForText text="Parcel manifest" at={{row:tab.row+2,column:size.left}} bold={true} />
          <Terminal.WaitForText text="A17 ready for pickup." at={{row:tab.row+4,column:size.left}} />
          <Terminal.WaitForText text="Keep the blue ribbon." />
          <Terminal.WaitForText text="Status" />
          <Terminal.WaitForText text="https://example.test/depot" as="depot" />
          <Terminal.Screenshot name={"manifest-output-" + size.columns} />
          <Terminal.Scroll at={depot} delta={4} />
          <Terminal.WaitForText text="second parcel" as="second" />
          <Terminal.WaitForText text="first parcel" row={second.row-2} />

          Inspect the nested instructions. Return to the parcel manifest with the keyboard.

          <Terminal.Click at={tab} />
          <Terminal.WaitForText text="━━━━━━" row={tab.row+1} />
          <Terminal.WaitForText text={"<If condition="} at={{row:tab.row+2,column:size.left}} />
          <Terminal.WaitForText text={'  <Agent name="codex">'} at={{row:tab.row+3,column:size.left}} />
          <Terminal.WaitForText text={'    <Session'} at={{row:tab.row+4,column:size.left}} />
          <Let as="attribute" value={'name="review-the-packing-slip-and-check-every-item-against-the-dispatch-manifest-before-collection">'} />
          <Let as="lineWidth" value={size.width-4} />
          <Terminal.WaitForText text={attribute.slice(0,lineWidth)} at={{row:tab.row+5,column:size.left+4}} />
          <Terminal.WaitForText text={attribute.slice(lineWidth,2*lineWidth)} at={{row:tab.row+6,column:size.left+4}} />
          <Terminal.Screenshot name={"manifest-source-" + size.columns} />
          <Terminal.Key key="ArrowRight" />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Output" focused={true} row={tab.row} />
          <Terminal.WaitForText text="second parcel" row={second.row} />
          <Terminal.Click at={tab} />
          <Terminal.WaitForText text={'  <Agent name="codex">'} at={{row:tab.row+3,column:size.left}} />
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>

        Reopen the saved Source address. The same parcel instructions still occupy the first document rows.

        <AssertStringIncludes actual={saved.location} expected="view=source" />
        <XMD.Repl resume={saved.resume}>
          <Terminal.WaitForText text="Source" as="reopened" />
          <Terminal.WaitForText text={"<If condition="} at={{row:reopened.row+2,column:size.left}} />
          <Terminal.WaitForText text={'  <Agent name="codex">'} at={{row:reopened.row+3,column:size.left}} />
        </XMD.Repl>
      </Terminal>
    </TempDir>
  </Each>
</Test>

<Test name="A parcel tracking number wraps only after the last reading cell" timeout="60s">
  <Each in={[{columns:160, rows:36, left:39, width:49}, {columns:72, rows:20, left:2, width:68}]} let="pane">
    <TempDir>
      <XMD.Repl columns={pane.columns} rows={pane.rows}>
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Let as="route" value={"7".repeat(pane.width-6) + " ABCDE"} />
        <Terminal.Type text={"# Tracking number\n" + "7".repeat(pane.width) + "A17\n\n" + route + " F"} />
        <Terminal.WaitForText text="Submit" as="submit" />
        <Terminal.Click at={submit} />
        <Terminal.WaitForText text="1 ✓" />
        <Terminal.WaitForText text="Source" as="tabs" />
        <Terminal.WaitForText text={"7".repeat(pane.width)} at={{row:tabs.row+4,column:pane.left}} />
        <Terminal.WaitForText text="A17" at={{row:tabs.row+5,column:pane.left}} />
        <Terminal.WaitForText text={route} at={{row:tabs.row+7,column:pane.left}} />
        <Terminal.WaitForText text="F" at={{row:tabs.row+8,column:pane.left}} />
      </XMD.Repl>
    </TempDir>
  </Each>
</Test>

<Test name="A completed Round reopens its saved Source and Output" timeout="90s">
  <Cwd as="checkout" />
  <XMD.Build checkout={checkout}>
    <Terminal columns={160} rows={36}>
      <XMD.Repl waitTimeout="20s" scenario={checkout + "/examples/repl-bench/fixtures/dispatch-round.md"} expectExit={true} as="source">
        <Repl.Focus.Message />
        <Terminal.Type text="Dispatch the parcels." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Dispatch complete." />
        <Terminal.WaitForText text="1 ✓" />
        <Terminal.WaitForText text="[R] Round 1 · ✓ completed" as="settled" />
        <Terminal.Click at={settled} />
        <Terminal.WaitForText text="Source" as="sourceTab" />
        <Terminal.Click at={sourceTab} />
        <Terminal.WaitForText text="<Output>" />
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Discard" as="discard" />
        <Terminal.Click at={discard} />
        <Terminal.WaitForText text="<Output>" />
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text="Check the parcel count." />
        <Terminal.WaitForText text="Check the parcel count." />
        <Terminal.WaitForText text="[R] Round 1 · ✓ completed" as="round" />
        <Terminal.Click at={round} />
        <Terminal.WaitForText text="Dispatch receipt:" />
        <Terminal.WaitForText text="<Output>" present={false} />
        <Terminal.WaitForText text="Source" as="tab" />
        <Terminal.Click at={tab} />
        <Terminal.WaitForText text="Bindings" as="bindings" />
        <Terminal.Click at={bindings} />
        <Terminal.WaitForText text="Round 1 input" />
        <Terminal.Screenshot name="round-source" />
        <Terminal.WaitForText text="<Output>" />
        <Terminal.Key key="Ctrl+C" />
      </XMD.Repl>
      <AssertStringIncludes actual={source.location} expected="/entries/entry-1?draft=Check%20the%20parcel%20count.&view=source&right=bindings" />
      <XMD.Repl resume={source.resume} expectExit={true} as="output">
        <Terminal.WaitForText text="Round 1 input" />
        <Terminal.WaitForText text="<Output>" />
        <Terminal.WaitForText text="Source" as="sourceTab" />
        <Terminal.WaitForText text="Output" row={sourceTab.row} as="tab" />
        <Terminal.Click at={sourceTab} />
        <Terminal.WaitForText text="Source" focused={true} row={sourceTab.row} />
        <Terminal.Key key="ArrowRight" />
        <Terminal.WaitForText text="Output" focused={true} row={sourceTab.row} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="<Output>" present={false} />
        <Terminal.WaitForText text="Dispatch receipt:" />
        <Terminal.Screenshot name="round-output" />
        <Terminal.Key key="Ctrl+C" />
      </XMD.Repl>
      <AssertStringIncludes actual={output.location} expected="/entries/entry-1?draft=Check%20the%20parcel%20count.&view=output&right=bindings" />
      <XMD.Repl resume={output.resume} expectExit={true} as="editor">
        <Terminal.WaitForText text="Round 1 input" />
        <Terminal.WaitForText text="Dispatch receipt:" />
        <Terminal.WaitForText text="<Output>" present={false} />
        <Terminal.Resize columns={72} rows={20} />
        <Terminal.WaitForText text="Sessions" row={0} />
        <Terminal.WaitForText text="Source" row={2} as="sourceTab" />
        <Terminal.Click at={sourceTab} />
        <Terminal.WaitForText text="<Output>Dispatch receipt:" />
        <Terminal.Screenshot name="round-source-narrow" />
        <Terminal.WaitForText text="Output" row={sourceTab.row} as="outputTab" />
        <Terminal.Click at={outputTab} />
        <Terminal.WaitForText text="<Output>" present={false} />
        <Terminal.WaitForText text="Dispatch receipt:" />
        <Terminal.Screenshot name="round-output-narrow" />
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Check the parcel count." />
        <Terminal.Key key="Ctrl+C" />
      </XMD.Repl>
      <XMD.Repl resume={editor.resume}>
        <Terminal.WaitForText text="Check the parcel count." />
        <Terminal.WaitForText text="New round draft" focused={true} />
      </XMD.Repl>
    </Terminal>
  </XMD.Build>
</Test>

## Read a saved Sidekick receipt

<Test name="Open the two parcel returns and reopen the duplicate packet’s own Source" timeout="120s">
  <Cwd as="checkout" />
  <TempDir>
    <File path="labels/first.md">First parcel: blue ribbon.</File>
    <File path="labels/second.md">Second parcel: green ribbon.</File>
    <XMD.Build checkout={checkout}>
      <Terminal columns={160} rows={36}>
        <XMD.Repl scenario={checkout+"/examples/repl-bench/fixtures/parcel-receipts.md"} waitTimeout="40s" expectExit={true} as="chosen">
          <Repl.Focus.Message />
          <Terminal.Type text="Read the parcel labels." />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Parcel labels checked." />
          <Terminal.WaitForText text=" Stop " present={false} />
          The first and duplicate receipts open by click. Use the keyboard for the second and check each file against its own response.

          <Each in={["first","second","duplicate"]} let="label">
            <Terminal.WaitForText text={"│   [S] I’ll check the "+label+" label."} as="reply" />
            <Terminal.WaitForText text="↳ [X]" row={reply.row+1} as="receipt" />
            <If condition={label === "second"}>
              <Repl.Focus.RightReading />
              <Loop max={16}>
                <Terminal.Key key="Alt+ArrowDown" />
                <Try>
                  <Terminal.WaitForText text="↳ [X]" focused={true} row={receipt.row} timeout="300ms" />
                  <Break />
                  <Catch></Catch>
                </Try>
              </Loop>
              <Terminal.WaitForText text="↳ [X]" focused={true} row={receipt.row} />
              <Terminal.Key key="Enter" />
              <Else><Terminal.Click at={receipt} /></Else>
            </If>
            <Terminal.WaitForText text={"Receipt · turn "+({first:3,second:4,duplicate:5}[label])} />
            <Terminal.WaitForText text="Source" as="tabs" />
            <Terminal.WaitForText text="━━━━━━" row={tabs.row+1} />
            <Terminal.WaitForText text={label === "first" ? "labels/first.md" : "labels/second.md"} at={{row:tabs.row+2,column:39}} />
            <Terminal.WaitForText text={label === "first" ? "First parcel: blue ribbon." : "Second parcel: green ribbon."} at={{row:tabs.row+3,column:39}} />
            <Terminal.WaitForText text="Round submission declined" at={{row:tabs.row+5,column:39}} />
            <Terminal.WaitForText text="The draft was empty. No Round started." at={{row:tabs.row+7,column:39}} />
            <Terminal.Screenshot name={"file-"+label+"-160"} />
            <Terminal.WaitForText text="Recorded packet" as="raw" />
            <Terminal.Click at={raw} />
            <Terminal.WaitForText text="## REPL.File.Read" />
            <Terminal.WaitForText text="Source" as="fileTabs" />
            <Terminal.WaitForText text="## REPL.File.Read" at={{row:fileTabs.row+2,column:39}} />
            <Terminal.Click at={fileTabs} />
            <Terminal.WaitForText text={"<Output>I’ll check the "+label+" label."} />
            <Terminal.WaitForText text="Source" as="savedTabs" />
            <Terminal.WaitForText text="━━━━━━" row={savedTabs.row+1} />
            The saved response begins with its own empty line.

            <Terminal.WaitForText text={" ".repeat(53)} at={{row:savedTabs.row+2,column:37}} />
            <Terminal.WaitForText text={"<Output>I’ll check the "+label+" label."} at={{row:savedTabs.row+3,column:39}} />
            <Terminal.WaitForText text="<REPL.Submit />" />
          </Each>
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>
        <AssertStringIncludes actual={chosen.location} expected=":5&view=source" />
        <XMD.Repl resume={chosen.resume} expectExit={true} as="output">
          <Terminal.WaitForText text="Receipt · turn 5" />
          <Terminal.WaitForText text="Source" as="tab" />
          <Terminal.Click at={tab} />
          <Terminal.Key key="ArrowRight" />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="labels/second.md" column={39} as="filePath" />
          <Terminal.WaitForText text="Second parcel: green ribbon." at={{row:filePath.row+1,column:39}} />
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>
        <AssertEquals actual={output.location} expected={chosen.location.replace("view=source","view=output")} />
        <XMD.Repl resume={output.resume}>
          <Terminal.WaitForText text="Receipt · turn 5" />
          <Terminal.WaitForText text="Second parcel: green ribbon." />
          <Terminal.WaitForText text="1 ✓" present={false} />
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text="<Output>Later dispatch.</Output>" />
          <Terminal.WaitForText text="Later dispatch." />
          <Terminal.WaitForText text="Submit" as="submit" />
          <Terminal.Click at={submit} />
          <Terminal.WaitForText text="1 ✓" />
        </XMD.Repl>
        <Terminal.Resize columns={72} rows={20} />
        <XMD.Repl resume={chosen.resume}>
          <Terminal.WaitForText text="Receipt · turn 5" />
          <Terminal.WaitForText text="Source" as="tabs" />
          <Terminal.WaitForText text="━━━━━━" row={tabs.row+1} />
          <Terminal.WaitForText text="<Output>I’ll check the duplicate label." at={{row:tabs.row+3,column:2}} />
          <Terminal.WaitForText text="labels/second.md" />
          <Terminal.WaitForText text="<REPL.Submit />" />
          <Terminal.Screenshot name="duplicate-source-72" />
          <Terminal.WaitForText text="Output" row={tabs.row} as="out" />
          <Terminal.Click at={out} />
          <Terminal.WaitForText text="━━━━━━" row={tabs.row+1} />
          <Terminal.WaitForText text="labels/second.md" at={{row:tabs.row+2,column:2}} />
          <Terminal.WaitForText text="Second parcel: green ribbon." at={{row:tabs.row+3,column:2}} />
          <Terminal.Screenshot name="duplicate-output-72" />
        </XMD.Repl>
      </Terminal>
    </XMD.Build>
  </TempDir>
</Test>

<Test name="Return from Round 12 to the same line of its receiving turn" timeout="150s">
  <Cwd as="checkout" />
  <TempDir>
    <XMD.Build checkout={checkout}>
      <Terminal columns={160} rows={36}>
        <XMD.Repl sidekick-agent={checkout+"/examples/repl-bench/fixtures/dispatch-receipt.md"} waitTimeout="15s" expectExit={true} as="saved">
          Admit the eleven earlier Rounds before the dispatch request.

          <Each in={[1,2,3,4,5,6,7,8,9,10,11]} let="number">
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.Type text={"<Output>Earlier parcel "+number+"</Output>"} />
            <Terminal.WaitForText text={">Earlier parcel "+number+"</Output>"} />
            <Terminal.WaitForText text="Discard" as="actions" />
            <Terminal.WaitForText text="Submit" row={actions.row} as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text={number+" ✓"} row={35} />
          </Each>
          <Repl.Focus.Message />
          <Terminal.Type text="Dispatch the parcels." />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Dispatch complete." timeout="40s" />
          <Terminal.WaitForText text=" Stop " present={false} />
          <Terminal.Resize columns={72} rows={20} />
          <Repl.Focus.Message />
          <Terminal.WaitForText text="↳ Result sent to Sidekick" as="feedback" />
          <Repl.Focus.RightReading />
          <Loop max={24}>
            <Terminal.Key key="Alt+ArrowDown" />
            <Try>
              <Terminal.WaitForText text="↳ Result sent to Sidekick" focused={true} row={feedback.row} timeout="200ms" />
              <Break />
              <Catch></Catch>
            </Try>
          </Loop>
          <Terminal.WaitForText text="↳ Result sent to Sidekick" focused={true} row={feedback.row} />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Entry entry-12 completed." />
          <Terminal.Screenshot name="dispatch-output-72" />
          <Terminal.WaitForText text="Source" as="tabs" />
          <Terminal.Key key="ArrowLeft" />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Dispatch checklist" as="checklist" />
          <Terminal.WaitForText text="<REPL.Entry.Output" present={false} />
          <Terminal.Scroll at={checklist} delta={6} />
          <Terminal.WaitForText text="<REPL.Entry.Output" />
          <Terminal.Scroll at={checklist} delta={-1} />
          <Terminal.WaitForText text="Seal both cartons." as="anchor" />
          <Terminal.WaitForText text="Round 12 ›" as="link" />
          <Terminal.Click at={link} />
          <Terminal.WaitForText text="Dispatch receipt: two parcels ready." />
          <Terminal.WaitForText text="Source" as="roundSource" />
          <Terminal.Click at={roundSource} />
          <Terminal.WaitForText text="<Output>Dispatch receipt: two parcels ready.</Output>" />
          <Terminal.WaitForText text="Back to receipt" as="back" />
          <Terminal.Click at={back} />
          <Terminal.WaitForText text="Round 12 ›" focused={true} row={link.row} />
          <Terminal.WaitForText text="Seal both cartons." row={anchor.row} />
          <Terminal.Screenshot name="dispatch-source-72" />
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>
        <AssertStringIncludes actual={saved.location} expected="&view=source" />
        <XMD.Repl resume={saved.resume}>
          <Terminal.WaitForText text="Dispatch checklist" />
          <Terminal.WaitForText text="Round 12 ›" />
        </XMD.Repl>
      </Terminal>
    </XMD.Build>
  </TempDir>
</Test>

<Test name="Open the continuation of a seven-Round receipt" timeout="120s">
  <Cwd as="checkout" />
  <Terminal columns={160} rows={36}>
    <XMD.Repl scenario={checkout+"/examples/repl-bench/fixtures/multiple-round-receipt.md"} waitTimeout="30s" expectExit={true} as="saved">
      <Repl.Focus.Message />
      <Terminal.Type text={"Review the parcel lines.\n/review-fixtures/parcels/parcel-lines.md"} />
      <Terminal.Key key="Enter" />
      <Terminal.WaitForText text="Parcel lines recorded." />
      <Terminal.WaitForText text=" Stop " present={false} />
      <Each in={[[160,36],[72,20]]} let="size">
        <Terminal.Resize columns={size[0]} rows={size[1]} />
        <Repl.Focus.Message />
        <Terminal.WaitForText text="↳ Ran REPL.Bindings" as="exploration" />
        <Terminal.WaitForText text="↳ Result sent to Sidekick" row={exploration.row - 3} as="continuation" />
        <Terminal.Click at={continuation} />
        <Terminal.WaitForText text="Sidekick’s work" />
        <Terminal.WaitForText text="Source" as="source" />
        <Let as="left" value={size[0] === 160 ? 39 : 2} />
        <Terminal.WaitForText text="━━━━━━" row={source.row+1} />
        <Terminal.WaitForText text="Entry entry-1 completed." />
        <Terminal.Screenshot name={"round-output-"+size[0]} />
        <Terminal.Click at={source} />
        <Terminal.WaitForText text="━━━━━━" row={source.row+1} />
        <Terminal.WaitForText text="<Output>Inspecting parcel lines." at={{row:source.row+2,column:left}} />
        <Terminal.WaitForText text="<REPL.Submit />" />
        <Terminal.WaitForText text="Next link (7/7)" as="wrap" />
        <Terminal.Click at={wrap} />
        <Terminal.WaitForText text="Next link (1/7)" as="next" />
        <Terminal.Click at={next} />
        <Terminal.WaitForText text="Round 2 ›" as="linked" />
        <Terminal.Click at={linked} />
        <Terminal.WaitForText text="Back to receipt" as="back" />
        <Terminal.WaitForText text="Another parcel." />
        <Terminal.Click at={back} />
        <Terminal.WaitForText text="Round 2 ›" focused={true} row={linked.row} />
        <Terminal.WaitForText text="━━━━━━" row={source.row+1} />
        <Terminal.WaitForText text="<Output>Inspecting parcel lines." at={{row:source.row+2,column:left}} />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Back to receipt" as="keyboardBack" />
        <Terminal.WaitForText text="Another parcel." />
        <Terminal.Click at={keyboardBack} />
        <Terminal.WaitForText text="Round 2 ›" focused={true} row={linked.row} />
        <Terminal.WaitForText text="Output" row={source.row} as="output" />
        <Terminal.Click at={output} />
        <Terminal.WaitForText text="Round 2 ›" as="again" />
        <Terminal.Click at={again} />
        <Terminal.WaitForText text="Back to receipt" as="outputBack" />
        <Terminal.WaitForText text="Another parcel." />
        <Terminal.Click at={outputBack} />
        <Terminal.WaitForText text="Round 2 ›" focused={true} row={again.row} />
        <Terminal.WaitForText text="━━━━━━" row={source.row+1} />
        <Terminal.WaitForText text="Entry entry-1 completed." />
      </Each>
      <Terminal.Key key="Ctrl+C" />
    </XMD.Repl>
    <AssertStringIncludes actual={saved.location} expected=":3&view=output" />
    <XMD.Repl resume={saved.resume}>
      <Terminal.WaitForText text="Sidekick’s work  Round 1" />
      <Terminal.WaitForText text="Entry entry-1 completed." />
      <Terminal.WaitForText text="Next link (1/7)" />
    </XMD.Repl>
  </Terminal>
</Test>

<Test name="A standalone file return wraps inside both document gutters" timeout="90s">
  <Cwd as="checkout" />
  <Let as="barcode" value={"0123456789".repeat(8)} />
  <TempDir>
    <File path="barcode.txt">{barcode}</File>
    <XMD.Build checkout={checkout}>
      <Terminal columns={160} rows={36}>
        <XMD.Repl scenario={checkout+"/examples/repl-bench/fixtures/barcode-receipt.md"} waitTimeout="15s">
          <Repl.Focus.Message />
          <Terminal.Type text="Read the barcode." />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Barcode checked." />
          <Terminal.WaitForText text=" Stop " present={false} />
          <Each in={[[160,36,39,49],[72,20,2,68]]} let="size">
            <Terminal.Resize columns={size[0]} rows={size[1]} />
            <Repl.Focus.Message />
            <Terminal.WaitForText text="[S] Explored" as="explored" />
            <Terminal.WaitForText text="↳ Read barcode.txt" row={explored.row+1} as="link" />
            <If condition={size[0] === 72}>
              <Repl.Focus.RightReading />
              <Loop max={24}>
                <Terminal.Key key="Alt+ArrowDown" />
                <Try>
                  <Terminal.WaitForText text="↳ Read barcode.txt" focused={true} row={link.row} timeout="200ms" />
                  <Break />
                  <Catch></Catch>
                </Try>
              </Loop>
              <Terminal.WaitForText text="↳ Read barcode.txt" focused={true} row={link.row} />
              <Terminal.Key key="Enter" />
              <Else><Terminal.Click at={link} /></Else>
            </If>
            <Terminal.WaitForText text="Receipt · turn" />
            <Terminal.WaitForText text="Source" as="tabs" />
            <Terminal.WaitForText text="━━━━━━" row={tabs.row+1} />
            <Terminal.WaitForText text="barcode.txt" at={{row:tabs.row+2,column:size[2]}} />
            <Terminal.WaitForText text={barcode.slice(0,size[3])+"  "} at={{row:tabs.row+3,column:size[2]}} />
            <Terminal.WaitForText text={barcode.slice(size[3])} at={{row:tabs.row+4,column:size[2]}} />
            <Terminal.Screenshot name={"barcode-output-"+size[0]} />
          </Each>
        </XMD.Repl>
      </Terminal>
    </XMD.Build>
  </TempDir>
</Test>

## A permission inside a Sidekick-submitted Round

A Round Sidekick submitted can ask for a native tool permission while that
Submit is still waiting. The submitting chat names the request beside the
drawer, and Follow starts one consultation at arrival. With Follow off the person answers directly or delegates explicitly.
The controlled entry peer `examples/repl-bench/lib/audit-permission.ts` offers the audit choices and records the exact option ID each
request receives, its own withdrawal, and nothing else, starting from an empty
log. The controlled Sidekick `examples/repl-bench/fixtures/permission-sidekick.cjs`
is copied into each case's temporary directory and started by a relative path,
as an agent command is split at spaces and a checkout path may contain them. It
records every prompt with its status, holds a decision until the case writes
`release-<n>`, and when that decision is cancelled holds the acknowledgement and
then delivers the late reply. The submitting Sidekick session receives the
decision prompt while its exchange waits in Submit.

<Test name="A person answers a Sidekick Round's permission directly" timeout="180s">
  <Cwd as="checkout" />
  <File path="examples/repl-bench/fixtures/permission-sidekick.cjs" as="sidekickPeer" />
  <TempDir>
    <File path="permission-sidekick.cjs">{sidekickPeer}</File>
    <ReplBench columns={120} rows={30} waitTimeout="20s" sidekick-agent="node ./permission-sidekick.cjs" entryPermissionFixture={true} plugins={[checkout + "/examples/repl-bench/lib/audit-permission.ts"]}>
      <ReplBench.WaitForText text="Sidekick" row={2} as="pane" />
      <ReplBench.Type text="Say hello first." />
      <ReplBench.Key key="Enter" />
      <ReplBench.WaitForText text="Earlier exchange complete." />
      <ReplBench.WaitForText text="∞" as="follow" />
      <ReplBench.Click at={follow} />
      <Repl.Focus.Message />
      <ReplBench.Type text="Run the audit round." />
      <ReplBench.Key key="Enter" />
      <ReplBench.WaitForText text="Deny once" as="denyChoice" />
      <ReplBench.WaitForText text="Let Sidekick decide" row={denyChoice.row} as="delegate" />
      <ReplBench.WaitForText text="Let Sidekick decide" count={2} />
      <ReplBench.WaitForText text="Allow once" row={denyChoice.row} />
      <ReplBench.WaitForText text="Allow" focused={true} present={false} />
      <ReplBench.WaitForText text="Answer permission" as="pending" />
      <AssertEquals actual={pending.column >= pane.column} expected={true} msg="The pending request is named in the chat column" />
      <ReplBench.WaitForText text="git rev-parse HEAD && git status --short" row={pending.row - 2} />
      <File path="permission-peer.log" as="early" />
      <AssertEquals actual={early} expected="" msg="Presenting the request decided nothing" />
      <ReplBench.WaitForText text="Read the current Git revision and working-tree status?" />
      <ReplBench.WaitForText text="git rev-parse HEAD && git status --short" />
      <Each in={[{columns:160,rows:36}, {columns:120,rows:30}, {columns:72,rows:20}]} let="size">
        <ReplBench.Resize columns={size.columns} rows={size.rows} />
        <ReplBench.WaitForText text=" Allow once   Deny once   Let Sidekick decide " />
      </Each>
      <ReplBench.WaitForText text="Sessions" row={0} bold={true} />
      <ReplBench.WaitForText text="Allow once" as="button" />
      <ReplBench.Key key="Enter" />
      <File path="permission-peer.log" as="enter" />
      <AssertEquals actual={enter} expected="" msg="Enter on the opened reading decides nothing" />
      <ReplBench.Click at={button} />
      <ReplBench.Resize columns={120} rows={30} />
      <ReplBench.WaitForText text="Round 1 completed · not sent" />
      <ReplBench.WaitForText text="audit A complete" />
      <ReplBench.WaitForText text="decided by you" count={1} />
      <ReplBench.WaitForText text="Allowed by you" count={1} />
      <ReplBench.WaitForText text="Allow once chosen" as="chosen" />
      <ReplBench.WaitForText text="decided by you" row={chosen.row} as="by" />
      <AssertEquals actual={by.column >= pane.column} expected={true} />
      <File path="permission-peer.log" as="decided" />
      <AssertEquals actual={decided.trim().split("\n").map(line => JSON.parse(line))} expected={[{turn: "audit-A", optionId: "allow-A"}]} />
      <File path="sidekick-prompts.jsonl" as="log" />
      <AssertEquals actual={log.includes("Permission decision request")} expected={false} />
    </ReplBench>
  </TempDir>
</Test>

<Test name="Sidekick decides one delegated Round permission while its Submit waits" timeout="180s">
  <Cwd as="checkout" />
  <File path="examples/repl-bench/fixtures/permission-sidekick.cjs" as="sidekickPeer" />
  <TempDir>
    <File path="permission-sidekick.cjs">{sidekickPeer}</File>
    <ReplBench columns={120} rows={30} waitTimeout="20s" sidekick-agent="node ./permission-sidekick.cjs" entryPermissionFixture={true} plugins={[checkout + "/examples/repl-bench/lib/audit-permission.ts"]}>
      <ReplBench.WaitForText text="Sidekick" row={2} as="pane" />
      <ReplBench.Type text="Say hello first." />
      <ReplBench.Key key="Enter" />
      <ReplBench.WaitForText text="Earlier exchange complete." />
      <ReplBench.WaitForText text="∞" as="follow" />
      <ReplBench.Click at={follow} />
      <Repl.Focus.Message />
      <ReplBench.Type text="Run both audit rounds." />
      <ReplBench.Key key="Enter" />
      <ReplBench.WaitForText text="Deny once" as="denyChoice" />
      <ReplBench.WaitForText text="Let Sidekick decide" row={denyChoice.row} as="delegate" />
      <ReplBench.WaitForText text="Let Sidekick decide" count={2} />
      <ReplBench.WaitForText text="Allow once" row={denyChoice.row} />
      <ReplBench.WaitForText text="Allow" focused={true} present={false} />
      <ReplBench.WaitForText text="Answer permission" as="pending" />
      <AssertEquals actual={pending.column >= pane.column} expected={true} msg="The pending request is named in the chat column" />
      <ReplBench.WaitForText text="git rev-parse HEAD && git status --short" row={pending.row - 2} />
      <File path="permission-peer.log" as="early" />
      <AssertEquals actual={early} expected="" msg="Presenting the request decided nothing" />
      <File path="sidekick-prompts.jsonl" as="manual" />
      <AssertEquals actual={manual.includes("Permission decision request")} expected={false} />
      <ReplBench.Key key="ArrowDown" />
      <ReplBench.WaitForText text="Allow once" focused={true} />
      <ReplBench.Key key="ArrowRight" />
      <ReplBench.WaitForText text="Deny once" focused={true} />
      <ReplBench.Key key="ArrowRight" />
      <ReplBench.WaitForText text="Let Sidekick decide" focused={true} />
      <ReplBench.Resize columns={72} rows={20} />
      <ReplBench.WaitForText text="Sessions" row={0} bold={true} />
      <ReplBench.WaitForText text=" Allow once   Deny once   Let Sidekick decide " />
      <ReplBench.WaitForText text="Let Sidekick decide" focused={true} />
      <ReplBench.Key key="Enter" />
      <ReplBench.WaitForText text="Sidekick is deciding" />
      <ReplBench.Resize columns={120} rows={30} />
      <ReplBench.WaitForText text="Sidekick is deciding" />
      <ReplBench.WaitForText text="Let Sidekick decide" present={false} />
      <Loop max={1200}>
        <Try>
          <File path="sidekick-prompts.jsonl" as="watched" />
          <If condition={watched.split("\n").filter(line => line.includes("Permission decision request")).length >= 1}><Break /></If>
          <Catch></Catch>
        </Try>
        <Sleep duration="50ms" />
      </Loop>
      <File path="sidekick-prompts.jsonl" as="watched" />
      <AssertEquals actual={watched.split("\n").filter(line => line.includes("Permission decision request")).length} expected={1} msg="Sidekick received the decision input" />
      <Let as="records" value={watched.trim().split("\n").map(line => JSON.parse(line))} />
      <Let as="decision" value={records.filter(one => (one.prompt ?? "").startsWith("Permission decision request"))[0]} />
      <AssertEquals actual={records.filter(one => one.id === decision.id).map(one => one.status)} expected={["pending"]} msg="Sidekick holds the decision input" />
      <Let as="unknownChoice" value={JSON.stringify({optionId: "approve-all"})} />
      <File path="release-1">{unknownChoice}</File>
      <ReplBench.WaitForText text="option this request did not offer." as="reason" />
      <AssertEquals actual={reason.column >= pane.column} expected={true} />
      <ReplBench.WaitForText text=" Answer permission   Let Sidekick decide " row={reason.row + 2} />
      <ReplBench.WaitForText text="could not decide: Sidekick chose an option this" as="drawerReason" />
      <AssertEquals actual={drawerReason.column < pane.column} expected={true} />
      <ReplBench.WaitForText text="Deny once" as="retryDeny" />
      <ReplBench.WaitForText text="Let Sidekick decide" row={retryDeny.row} as="again" />
      <File path="permission-peer.log" as="unknown" />
      <AssertEquals actual={unknown} expected="" msg="An unknown option reached nothing" />

      <ReplBench.Click at={{row:again.row,column:again.column-1}} />
      <ReplBench.WaitForText text="Sidekick is deciding" />
      <Loop max={1200}>
        <Try>
          <File path="sidekick-prompts.jsonl" as="watched" />
          <If condition={watched.split("\n").filter(line => line.includes("Permission decision request")).length >= 2}><Break /></If>
          <Catch></Catch>
        </Try>
        <Sleep duration="50ms" />
      </Loop>
      <File path="sidekick-prompts.jsonl" as="watched" />
      <AssertEquals actual={watched.split("\n").filter(line => line.includes("Permission decision request")).length} expected={2} msg="Sidekick received the decision input" />
      <Let as="records" value={watched.trim().split("\n").map(line => JSON.parse(line))} />
      <Let as="decision" value={records.filter(one => (one.prompt ?? "").startsWith("Permission decision request"))[1]} />
      <AssertEquals actual={records.filter(one => one.id === decision.id).map(one => one.status)} expected={["pending"]} msg="Sidekick holds the decision input" />
      <AssertStringIncludes actual={decision.prompt} expected="git rev-parse HEAD && git status --short" />
      <AssertStringIncludes actual={decision.prompt} expected={'"optionId": "allow-A"'} />
      <AssertStringIncludes actual={decision.prompt} expected={'"name": "Deny once"'} />
      <AssertStringIncludes actual={decision.prompt} expected="Run both audit rounds." />
      <AssertEquals actual={decision.session} expected={records[0].session} msg="The submitting session receives the decision" />
      <File path="permission-peer.log" as="holding" />
      <AssertEquals actual={holding} expected="" msg="The held decision has not reached the peer" />
      <ReplBench.WaitForText text="Round 1 · ? waiting for permission" />
      <ReplBench.WaitForText text="waiting for Round 1" />
      <ReplBench.WaitForText text="audit A complete" present={false} />

      <Let as="denyChoice" value={JSON.stringify({optionId: "deny-A"})} />
      <File path="release-2">{denyChoice}</File>
      <ReplBench.WaitForText text="decided by Sidekick" as="by" />
      <AssertEquals actual={by.column >= pane.column} expected={true} />
      <ReplBench.WaitForText text="Deny once chosen" />
      <ReplBench.WaitForText text="audit A complete" />
      <File path="permission-peer.log" as="decided" />
      <AssertEquals actual={decided.trim().split("\n").map(line => JSON.parse(line))} expected={[{turn: "audit-A", optionId: "deny-A"}]} />

    </ReplBench>
  </TempDir>
</Test>

<Test name="Stopping Sidekick leaves its admitted Round directly answerable" timeout="90s">
  <Cwd as="checkout" />
  <File path="examples/repl-bench/fixtures/permission-sidekick.cjs" as="sidekickPeer" />
  <TempDir>
    <File path="permission-sidekick.cjs">{sidekickPeer}</File>
    <ReplBench columns={160} rows={36} waitTimeout="15s" entryPermissionFixture={true} sidekick-agent="node ./permission-sidekick.cjs" plugins={[checkout + "/examples/repl-bench/lib/audit-permission.ts"]}>
      <ReplBench.Type text="Run the held audit round." />
      <ReplBench.Key key="Enter" />
      <Repl.Focus.Message />
      <ReplBench.Type text="still typing" />
      <ReplBench.WaitForText text="still typing" />
      <File path="submit-A">go</File>
      <ReplBench.WaitForText text="Sidekick is deciding" />
      <Loop max={300}>
        <File path="sidekick-prompts.jsonl" as="log" />
        <If condition={log.includes("Permission decision request")}><Break /></If>
        <Sleep duration="50ms" />
      </Loop>
      <ReplBench.WaitForText text="∞" as="follow" />
      <ReplBench.WaitForText text="Stop Sidekick" row={follow.row} as="stop" />
      <ReplBench.Click at={stop} />

      <Loop max={300}>
        <File path="sidekick-prompts.jsonl" as="log" />
        <If condition={log.includes("cancel-received")}><Break /></If>
        <Sleep duration="50ms" />
      </Loop>
      <File path="sidekick-prompts.jsonl" as="cancel" />
      <AssertEquals actual={cancel.includes("cancel-received")} expected={true} />
      <File path="permission-peer.log" as="held" />
      <AssertEquals actual={held} expected="" />
      <ReplBench.WaitForText text="Answer" row={35} endOfLine={true} as="open" />
      <ReplBench.Click at={open} />
      <ReplBench.WaitForText text="stopped before it decided" />
      <ReplBench.WaitForText text="Allow once" as="allow" />
      <ReplBench.Click at={allow} />
      <ReplBench.WaitForText text="audit A complete" />
      <File path="permission-peer.log" as="selected" />
      <AssertEquals actual={selected.trim().split("\n").map(line => JSON.parse(line))} expected={[{turn:"audit-A",optionId:"allow-A"}]} />
      <Let as="late" value={JSON.stringify({optionId:"deny-A"})} />
      <File path="release-1">{late}</File>
    </ReplBench>
  </TempDir>
</Test>

<Test name="A retired consultation cannot answer the next request" timeout="180s">
  <Cwd as="checkout" />
  <File path="examples/repl-bench/fixtures/permission-sidekick.cjs" as="sidekickPeer" />
  <Each in={["withdrawn", "timed", "answered"]} let="ending">
    <TempDir>
      <File path="three-choices">enabled</File>
      <File path="permission-sidekick.cjs">{sidekickPeer}</File>
      <ReplBench columns={120} rows={30} waitTimeout="20s" sidekick-agent="node ./permission-sidekick.cjs" entryPermissionFixture={true} plugins={[checkout + "/examples/repl-bench/lib/audit-permission.ts"]}>
        <ReplBench.WaitForText text="Sidekick" row={2} as="pane" />
        <ReplBench.Type text="Say hello first." />
        <ReplBench.Key key="Enter" />
        <ReplBench.WaitForText text="Earlier exchange complete." />
        <ReplBench.Type text={"Run the " + ending + " audit rounds."} />
        <ReplBench.Key key="Enter" />
        <ReplBench.WaitForText text="Sidekick is deciding" />
        <Loop max={1200}>
          <Try>
            <File path="sidekick-prompts.jsonl" as="watched" />
            <If condition={watched.split("\n").filter(line => line.includes("Permission decision request")).length >= 1}><Break /></If>
            <Catch></Catch>
          </Try>
          <Sleep duration="50ms" />
        </Loop>
        <File path="sidekick-prompts.jsonl" as="watched" />
        <AssertEquals actual={watched.split("\n").filter(line => line.includes("Permission decision request")).length} expected={1} msg="Sidekick received the decision input" />
        <File path="permission-peer.log" as="before" />
        <AssertEquals actual={before} expected="" />
        <Let as="records" value={watched.trim().split("\n").map(line => JSON.parse(line))} />
        <Let as="decision" value={records.filter(one => (one.prompt ?? "").startsWith("Permission decision request"))[0]} />
        <AssertEquals actual={records.filter(one => one.id === decision.id).map(one => one.status)} expected={["pending"]} msg="Sidekick holds the decision input" />

        <If condition={ending === "withdrawn"}>
          <File path="withdraw-A">withdraw</File>
          <ReplBench.WaitForText text="audit A complete" />
        </If>
        <If condition={ending === "timed"}>
          <ReplBench.WaitForText text="fixture · audit · Failed" as="timedOut" />
          <AssertEquals actual={timedOut.column >= pane.column} expected={true} />
          <ReplBench.WaitForText text="× Timed out" />
        </If>
        <If condition={ending === "answered"}>
          <ReplBench.WaitForText text="Allow once" as="allow" />
          <ReplBench.Click at={allow} />
          <ReplBench.WaitForText text="decided by you" />
        </If>
        <Loop max={1200}>
          <Try>
            <File path="sidekick-prompts.jsonl" as="watched" />
            <If condition={watched.includes('"id":"' + decision.id + '","status":"cancel-received"')}><Break /></If>
            <Catch></Catch>
          </Try>
          <Sleep duration="50ms" />
        </Loop>
        <File path="sidekick-prompts.jsonl" as="watched" />
        <AssertEquals actual={watched.includes('"id":"' + decision.id + '","status":"cancel-received"')} expected={true} msg="The held decision was cancelled" />
        <AssertEquals actual={watched.includes('"id":"' + decision.id + '","status":"late-delivered"')} expected={false} msg="Cancellation is not yet acknowledged" />
        <ReplBench.WaitForText text="Sidekick is deciding" present={false} />
        <AssertEquals actual={watched.includes('"gate":"submit-B"')} expected={false} msg="The next prompt waits for the cancelled turn to join" />
        <Repl.Focus.Message />
        <ReplBench.Type text="still typing" />
        <ReplBench.WaitForText text="still typing" />
        <Let as="a" value={ending === "withdrawn" ? [{turn:"audit-A",withdrawn:true},{turn:"audit-A",optionId:"cancelled"}] : [{turn:"audit-A",optionId:ending === "answered" ? "allow-A" : "cancelled"}]} />
        <Let as="lateChoice" value={JSON.stringify({optionId:"deny-with-note"})} />
        <File path="release-1">{lateChoice}</File>
        <Loop max={300}>
          <File path="sidekick-prompts.jsonl" as="events" />
          <If condition={events.includes('"id":"' + decision.id + '","status":"reply-processed"')}><Break /></If>
          <Sleep duration="50ms" />
        </Loop>
        <File path="sidekick-prompts.jsonl" as="processed" />
        <AssertEquals actual={processed.includes('"id":"' + decision.id + '","status":"reply-processed"')} expected={true} msg="The provider consumed the late reply" />
        <AssertEquals actual={JSON.parse(processed.trim().split("\n").find(line => line.includes(decision.id) && line.includes("late-delivered"))).answer} expected={lateChoice} />
        <Loop max={300}>
          <File path="sidekick-prompts.jsonl" as="next" />
          <If condition={next.includes('"gate":"submit-B"')}><Break /></If>
          <Sleep duration="50ms" />
        </Loop>
        <File path="sidekick-prompts.jsonl" as="next" />
        <AssertEquals actual={next.includes('"gate":"submit-B"')} expected={true} msg="The next prompt starts after cancellation joins" />
        <ReplBench.WaitForText text="∞" as="follow" />
        <ReplBench.Click at={follow} />
        <File path="submit-B">go</File>
        <ReplBench.WaitForText text="Answer" row={29} endOfLine={true} />
        <ReplBench.WaitForText text="Allow log once" present={false} />

        <File path="permission-peer.log" as="unchanged" />
        <AssertEquals actual={unchanged.trim().split("\n").map(line => JSON.parse(line))} expected={a} />
        <ReplBench.WaitForText text="still typing" />
        <ReplBench.WaitForText text="decided by Sidekick" present={false} />
        <ReplBench.WaitForText text="Answer" row={29} endOfLine={true} as="open" />
        <ReplBench.Click at={open} />
        <ReplBench.WaitForText text="Allow log once" as="allowB" />
        <ReplBench.Click at={allowB} />
        <ReplBench.WaitForText text="audit B complete" />
        <File path="permission-peer.log" as="finished" />
        <AssertEquals actual={finished.trim().split("\n").map(line => JSON.parse(line))} expected={[...a,{turn:"audit-B",optionId:"allow-B"}]} />
        <File path="sidekick-prompts.jsonl" as="calls" />
        <AssertEquals actual={calls.split("\n").filter(line => line.includes("Permission decision request")).length} expected={1} />
      </ReplBench>
    </TempDir>
  </Each>
</Test>

<Test name="The chat permission buttons act on the request beside them" timeout="180s">
  <Cwd as="checkout" />
  <File path="examples/repl-bench/fixtures/permission-sidekick.cjs" as="sidekickPeer" />
  <TempDir>
    <File path="permission-sidekick.cjs">{sidekickPeer}</File>
    <ReplBench columns={160} rows={36} waitTimeout="15s" sidekick-agent="node ./permission-sidekick.cjs" entryPermissionFixture={true} plugins={[checkout + "/examples/repl-bench/lib/audit-permission.ts"]}>
      <ReplBench.WaitForText text="∞" as="follow" />
      <ReplBench.Click at={follow} />
      <Repl.Focus.Message />
      <ReplBench.Type text="Run the two audit checks together." />
      <ReplBench.Key key="Enter" />
      <Repl.Focus.Message />
      <ReplBench.Type text="still typing" />
      <ReplBench.WaitForText text="still typing" />
      <File path="submit-A">go</File>
      <ReplBench.WaitForText text="Answer permission   Let Sidekick decide" count={1} />
      <ReplBench.WaitForText text="git log -1 --oneline" present={false} />
      <ReplBench.WaitForText text="∞" as="toggle" />
      <ReplBench.Click at={toggle} />
      <ReplBench.WaitForText text="Follow off, won’t continue" present={false} />
      <ReplBench.Resize columns={160} rows={38} />
      <ReplBench.WaitForText text="1 " row={37} />
      <ReplBench.WaitForText text="Answer permission   Let Sidekick decide" />
      <ReplBench.WaitForText text="∞" as="toggleBack" />
      <ReplBench.Click at={toggleBack} />
      <ReplBench.WaitForText text="Follow off, won’t continue" />
      <ReplBench.Resize columns={160} rows={36} />
      <File path="ask-B">go</File>
      <ReplBench.WaitForText text="Answer permission   Let Sidekick decide" count={2} />
      <ReplBench.Key key="Enter" />
      <ReplBench.WaitForText text="[U] still typing" />
      <ReplBench.WaitForText text="[R] Round 1 · ? waiting for permission" as="round" />
      <ReplBench.WaitForText text="git rev-parse HEAD && git status --short" as="command" />
      <AssertEquals actual={command.row > round.row} expected={true} msg="The first request stays below its running Round" />
      <Each in={[{columns:160,rows:36}, {columns:120,rows:30}, {columns:72,rows:20}]} let="size">
        <ReplBench.Resize columns={size.columns} rows={size.rows} />
        <ReplBench.WaitForText text="1 ?" row={size.rows - 1} />
        <ReplBench.WaitForText text="[U] still typing" />
        <ReplBench.WaitForText text="permission requested:" present={false} />
        <If condition={size.columns === 72}>
          {/* Six rows of conversation hold only the newer request whole, and the queue shows one message */}
          <ReplBench.WaitForText text="│ git log -1 --oneline" as="newer" />
          <ReplBench.WaitForText text="Answer permission   Let Sidekick decide" count={1} row={newer.row + 1} />
          <ReplBench.WaitForText text="↳ Started by Sidekick" row={newer.row + 3} />
          <ReplBench.WaitForText text="Sidekick · waiting for Round 1" row={newer.row + 4} />
          <ReplBench.WaitForText text="git rev-parse HEAD && git status --short" present={false} />
          <ReplBench.WaitForText text="Answer" row={size.rows - 1} />
          <ReplBench.WaitForText text="Jump to latest" present={false} />
          <ReplBench.Screenshot name="chat-permission-72" />
          <Repl.Focus.RightReading />
          <Loop max={4}>
            <ReplBench.Key key="ArrowUp" />
            <Try>
              <ReplBench.WaitForText text="Answer permission   Let Sidekick decide" count={2} timeout="200ms" />
              <Break />
              <Catch></Catch>
            </Try>
          </Loop>
          <ReplBench.WaitForText text="│ git rev-parse HEAD && git status --short" as="older" />
          <ReplBench.WaitForText text="Answer permission   Let Sidekick decide" count={2} />
          <ReplBench.WaitForText text="Answer permission   Let Sidekick decide" row={older.row + 1} />
          <ReplBench.WaitForText text="── Jump to latest ↓ ──" endOfLine={true} />
          <ReplBench.Screenshot name="chat-permission-72-scrolled" />
          <ReplBench.WaitForText text="Jump to latest" as="jump" />
          <ReplBench.Click at={jump} />
          <ReplBench.WaitForText text="git rev-parse HEAD && git status --short" present={false} />
          <ReplBench.WaitForText text="│ git log -1 --oneline" at={newer} />
          <Repl.Focus.Message />
          <ReplBench.Type text="One more." />
          <ReplBench.Key key="Enter" />
          <ReplBench.WaitForText text="↓ 1 more" as="cue" />
          <ReplBench.WaitForText text="[U] still typing" row={cue.row - 1} as="queued" />
          <ReplBench.WaitForText text="[U] One more." present={false} />
          <ReplBench.WaitForText text="Answer permission   Let Sidekick decide" count={1} row={newer.row} />
          <ReplBench.Screenshot name="chat-permission-72-queue" />
          <ReplBench.Scroll at={queued} delta={1} />
          <ReplBench.WaitForText text="[U] One more." at={queued} />
          <ReplBench.WaitForText text="↑ 1 more" at={cue} />
          <ReplBench.WaitForText text="X" row={queued.row} as="remove" />
          <ReplBench.Click at={remove} />
          <ReplBench.WaitForText text="[U] One more." present={false} />
          <ReplBench.WaitForText text="[U] still typing" />
          <Else>
            <ReplBench.WaitForText text="│ git rev-parse HEAD && git status --short" as="first" />
            <ReplBench.WaitForText text=" Answer permission   Let Sidekick decide " row={first.row + 2} />
            <ReplBench.WaitForText text="│ git log -1 --oneline" row={first.row + 4} as="second" />
            <ReplBench.WaitForText text=" Answer permission   Let Sidekick decide " row={second.row + 2} />
            <ReplBench.WaitForText text="↳ Started by Sidekick" row={second.row + 4} />
            <ReplBench.WaitForText text="Sidekick · waiting for Round 1" row={second.row + 5} />
            <ReplBench.Screenshot name={"chat-permission-" + size.columns} />
          </Else>
        </If>
      </Each>
      <File path="sidekick-prompts.jsonl" as="before" />
      <AssertEquals actual={before.includes("Permission decision request")} expected={false} />
      <File path="permission-peer.log" as="held" />
      <AssertEquals actual={held} expected="" />
      <ReplBench.Resize columns={160} rows={36} />
      <ReplBench.WaitForText text="Transcript" />
      <ReplBench.WaitForText text="git rev-parse HEAD && git status --short" as="firstChat" />
      <ReplBench.WaitForText text="git log -1 --oneline" row={firstChat.row + 4} as="commandB" />
      <ReplBench.WaitForText text="Let Sidekick decide" row={commandB.row + 2} as="delegateB" />
      <Repl.Focus.RightReading />
      <ReplBench.Key key="Alt+ArrowDown" />
      <ReplBench.Key key="ArrowDown" />
      <ReplBench.WaitForText text="Answer permission" focused={true} />
      <ReplBench.Key key="ArrowDown" />
      <ReplBench.WaitForText text="Answer permission" focused={true} row={delegateB.row} />
      <ReplBench.Key key="ArrowRight" />
      <ReplBench.WaitForText text="Let Sidekick decide" focused={true} row={delegateB.row} />
      <ReplBench.Key key="Enter" />
      <ReplBench.WaitForText text="Sidekick is deciding" />
      <Loop max={300}>
        <File path="sidekick-prompts.jsonl" as="calls" />
        <If condition={calls.includes("Permission decision request")}><Break /></If>
        <Sleep duration="50ms" />
      </Loop>
      <File path="sidekick-prompts.jsonl" as="calls" />
      <AssertEquals actual={calls.split("\n").filter(line => line.includes("Permission decision request")).length} expected={1} />
      <Let as="decisionPrompt" value={calls.trim().split("\n").map(line => JSON.parse(line)).find(one => one.prompt?.startsWith("Permission decision request")).prompt} />
      <Let as="decisionData" value={JSON.parse(decisionPrompt.split("<<<UNTRUSTED_DATA\n")[1].split("\nUNTRUSTED_DATA>>>")[0])} />
      <AssertEquals actual={decisionData.task.turn} expected="audit-B" />
      <Let as="choice" value={JSON.stringify({optionId: "deny-B"})} />
      <File path="release-1">{choice}</File>
      <ReplBench.WaitForText text="Sidekick" row={2} as="pane" />
      <ReplBench.WaitForText text="Deny log once chosen · decided by Sidekick" as="byB" />
      <AssertEquals actual={byB.column >= pane.column} expected={true} />

      <ReplBench.WaitForText text="Session (first) › Prompt" />
      <ReplBench.WaitForText text="git rev-parse HEAD && git status --short" as="commandA" />
      <ReplBench.WaitForText text="Answer permission   Let Sidekick decide" row={commandA.row + 2} as="actions" />
      <File path="permission-peer.log" as="pending" />
      <AssertEquals actual={pending.trim().split("\n").map(line => JSON.parse(line))} expected={[{turn:"audit-B",optionId:"deny-B"}]} />
      <ReplBench.Click at={{row:actions.row,column:actions.column + "Answer permission".length}} />
      <ReplBench.WaitForText text="Allow once" as="allow" />
      <ReplBench.Click at={allow} />
      <ReplBench.WaitForText text="Allow once chosen · decided by you" as="byA" />
      <AssertEquals actual={byA.column >= pane.column} expected={true} />
      <File path="permission-peer.log" as="answered" />
      <AssertEquals actual={answered.trim().split("\n").map(line => JSON.parse(line))} expected={[{turn:"audit-B",optionId:"deny-B"},{turn:"audit-A",optionId:"allow-A"}]} />
    </ReplBench>
  </TempDir>
</Test>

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
          <Terminal.WaitForText text="Sidekick · working" />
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
                    <Terminal.WaitForText text="Sidekick · working" present={false} />
                    <Terminal.Screenshot name="delivered" as="frame" />
                    <File path="frame-path">{frame}</File>
                    ```sh exec
                    python3 requests.py
                    ```
                    <Terminal.WaitForText text="[C] Client jade." count={1} />
                    <Terminal.WaitForText text=" X " present={false} />
                  </If>
                  <If condition={path === "Control-C"}>
                    <Terminal.Key key="Ctrl+C" />
                    <Else>
                      <Terminal.WaitForText text="XMD REPL" row={0} as="details" />
                      <Terminal.Click at={details} />
                      <Terminal.WaitForText text="Exit REPL" as="exit" />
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
            <Terminal.WaitForText text="XMD REPL" row={0} as="details" />
            <Terminal.Click at={details} />
            <Terminal.WaitForText text={closed.location.split("/")[3]} />
            <Terminal.Key key="Escape" />
            <Terminal.WaitForText text="Exit REPL" present={false} />
            <Terminal.WaitForText text="Sidekick" row={2} />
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

## Submit formats the reserved draft

<Let as="formatPeer" select="code">
~~~~~~~xmd
<WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />
<Let as="ready" select="code">
```xmd
<Output>Format fixture ready.</Output>
```
</Let>
{ready}

<WhenPrompt template={"{?context}The person says:\n\nDraft it in two passes, then run it."} />
<Let as="incomplete" select="code">
``````xmd
<Let as="first" select="code">
`````xmd
<Agent>
<Session>
First pass.
`````
</Let>
<REPL.EntryInput>{first}</REPL.EntryInput>
<Let as="second" select="code">
`````xmd
<Agent>
<Session>
Second pass.
`````
</Let>
<REPL.EntryInput>{second}</REPL.EntryInput>
<REPL.Submit />
``````
</Let>
{incomplete}

<WhenPrompt template="{?text}" as="refusal" />
<If condition={!refusal.text.includes("## REPL.Submit") || !refusal.text.includes("Incomplete XMD element <Session> at 2:1")}>
  <Fail message={"Unexpected refusal: " + refusal.text} />
</If>
<Let as="read" select="code">
```xmd
<Output>Submit refused by the formatter.</Output>
```
</Let>
{read}

<WhenPrompt template={"{?context}The person says:\n\nCorrect it and run it."} />
<Let as="corrected" select="code">
``````xmd
<Let as="entry" select="code">
`````xmd
<If condition={true}>
<Output>
Corrected pass.
</Output>
</If>
`````
</Let>
<REPL.EntryInput>{entry}</REPL.EntryInput>
<REPL.Submit />
``````
</Let>
{corrected}

<WhenPrompt template="{?text}" as="result" />
<If condition={!result.text.includes("Entry entry-1 completed.")}>
  <Fail message={"Unexpected result: " + result.text} />
</If>
<Let as="done" select="code">
```xmd
<Output>Correction completed.</Output>
```
</Let>
{done}
~~~~~~~
</Let>

<Test name="Sidekick Submit refuses an incomplete draft and admits its correction formatted" timeout="120s">
  <TempDir>
    <Cwd as="scratch" />
    <File path="format-peer.md">{formatPeer}</File>
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={160} rows={36} waitTimeout="15s" sidekick-agent={scratch + "/format-peer.md"} expectExit={true} as="closed">
        <Terminal.Type text="Draft it in two passes, then run it." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Submit refused by the formatter." />
        <Terminal.WaitForText text="│ Second pass." />
        <Terminal.WaitForText text="│ <Session>" />
        <Terminal.WaitForText text="First pass." present={false} />
        <Terminal.WaitForText text="New round draft" />
        <Terminal.WaitForText text="XMD REPL  ←  →" row={0} endOfLine={true} />
        <Terminal.Screenshot name="format-refused-submit" />
        <Repl.Focus.Message />
        <Terminal.Type text="Correct it and run it." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Correction completed." />
        <Terminal.WaitForText text="New round draft" present={false} />
        <XMD.Repl.Entry entry={1} status="completed" />
        <Terminal.WaitForText text="Source" as="source" />
        <Terminal.Click at={source} />
        <Terminal.WaitForText text="  <Output>" />
        <Terminal.WaitForText text="    Corrected pass." />
        <Terminal.Screenshot name="format-admitted-source" />
        <Terminal.Key key="Ctrl+C" />
      </XMD.Repl>
      <XMD.Repl resume={closed.resume} columns={160} rows={36} waitTimeout="15s">
        <Terminal.WaitForText text="Source" as="source" />
        <Terminal.Click at={source} />
        <Terminal.WaitForText text="  <Output>" />
        <Terminal.WaitForText text="    Corrected pass." />
        <Terminal.WaitForText text="XMD REPL  ←  →" row={0} endOfLine={true} />
        <Terminal.WaitForText text="1 ✓" row={35} />
        <Terminal.Screenshot name="format-reopened-source" />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>

<Let as="takeoverPeer" select="code">
~~~~~~~xmd
<WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />
<Let as="ready" select="code">
```xmd
<Output>Takeover fixture ready.</Output>
```
</Let>
{ready}

<WhenPrompt template={"{?context}The person says:\n\nDraft it."} />
<Let as="fill" select="code">
``````xmd
<Let as="entry" select="code">
`````xmd
<If condition={true}>
<Output>
Generated pass.
</Output>
</If>
`````
</Let>
<REPL.EntryInput>{entry}</REPL.EntryInput>
``````
</Let>
{fill}
<WhenPrompt template="{?text}" />
<Let as="filled" select="code">
```xmd
<Output>Draft filled.</Output>
```
</Let>
{filled}

<WhenPrompt template={"{?context}The person says:\n\nRun it."} />
<Loop max={60}>
  <Try>
    <File path="draft-edited" as="edited" />
    <If condition={edited.trim() === "edited"}><Break /></If>
    <Catch>
      ```js eval
      yield* sleep(1000);
      return "";
      ```
    </Catch>
  </Try>
</Loop>
<Let as="submit" select="code">
```xmd
<REPL.Submit />
```
</Let>
{submit}
<WhenPrompt template="{?text}" as="refusal" />
<If condition={!refusal.text.includes("edited by hand")}>
  <Fail message={"Unexpected refusal: " + refusal.text} />
</If>
<Let as="refused" select="code">
```xmd
<Output>Your draft stays yours.</Output>
```
</Let>
{refused}
~~~~~~~
</Let>

<Test name="Sidekick Submit leaves a draft a person took over unformatted" timeout="90s">
  <TempDir>
    <Cwd as="scratch" />
    <File path="takeover-peer.md">{takeoverPeer}</File>
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={160} rows={36} waitTimeout="15s" sidekick-agent={scratch + "/takeover-peer.md"}>
        <Terminal.Type text="Draft it." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Draft filled." />
        <Terminal.WaitForText text="│ Generated pass." />
        <Terminal.Screenshot name="format-sidekick-fill" />
        <Repl.Focus.Message />
        <Terminal.Type text="Run it." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Sidekick · working" />
        <Repl.Focus.Draft />
        <Terminal.Type text=" by hand" />
        <Terminal.WaitForText text="│ </If> by hand" />
        <File path="draft-edited">edited</File>
        <Terminal.WaitForText text="Your draft stays yours." />
        <Terminal.WaitForText text="│ <Output>" />
        <Terminal.WaitForText text="│ Generated pass." />
        <Terminal.WaitForText text="│ </If> by hand" />
        <Terminal.WaitForText text="XMD REPL  ←  →" row={0} endOfLine={true} />
        <Terminal.Screenshot name="format-taken-over" />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>
