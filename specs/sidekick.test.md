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
