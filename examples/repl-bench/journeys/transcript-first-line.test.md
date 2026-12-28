<Cwd as="checkout" />

<Test name="A Transcript message is its first text line cut to the pane's cells, and its event keeps every line" timeout="120s">
  <TempDir>
    <XMD.Repl columns={160} rows={36} plugins={[checkout + "/examples/repl-bench/fixtures/parcel-provider.ts"]} waitTimeout="15s">
      {/* A first line of 62 characters after blank lines and spaces, and one of wide glyphs longer than any row */}
      <Repl.Focus.Draft />
      <Terminal.Key key="Enter" />
      <Terminal.Type text={'<AgentProvider name="north" defaultAgent="Codex"><Session name="cap"><Prompt text={"\\n\\n  Count every northbound carton and crate on dock four. END-1771\\nSECOND-CAP-1771 stays in the event."} /></Session><Session name="wide"><Prompt text={"Wide ' + "\\u754c".repeat(40) + ' END-WIDE-1771\\nSECOND-WIDE-1771 stays in the event."} /></Session></AgentProvider>'} />
      <Terminal.WaitForText text="Submit" as="submit" />
      <Terminal.Click at={submit} />
      <Terminal.WaitForText text="1 ✓" />
      <Terminal.WaitForText text="XMD REPL    ←  →" row={0} endOfLine={true} />

      <Terminal.Resize columns={72} rows={20} />
      <Terminal.WaitForText text="Sessions" row={0} as="surface" />
      <Terminal.Click at={surface} />
      <Terminal.WaitForText text="Transcript" row={2} as="tab" />
      <Terminal.Click at={tab} />
      <Terminal.Region name="transcript">
        {/* Past sixty characters and whole: the row's cells, not a character count, bound it */}
        <Terminal.WaitForText text="[A] Count every northbound carton and crate on dock four. END-1771" endOfLine={true} as="cap" />
        <Terminal.WaitForText text="north reported on" endOfLine={true} row={cap.row + 1} />
        {/* Cut where the cells end, at a whole wide glyph, the mark ending the row */}
        <Terminal.WaitForText text={"[A] Wide " + "\u754c".repeat(29) + "\u2026"} endOfLine={true} row={cap.row + 3} as="wide" />
        <Terminal.WaitForText text={"north reported on Wide " + "\u754c".repeat(20) + "\u2026"} endOfLine={true} row={wide.row + 1} as="wideReply" />
        <AssertEquals actual={wide.column} expected={cap.column} />
        <AssertEquals actual={wideReply.column} expected={wide.column + 4} />
        <Terminal.WaitForText text="END-WIDE-1771" present={false} />
        <Terminal.WaitForText text="SECOND-CAP-1771" present={false} />
        <Terminal.WaitForText text="SECOND-WIDE-1771" present={false} />
      </Terminal.Region>
      <Terminal.Screenshot name="first-line-compact" />

      {/* The recorded event keeps the whole first line and every later one */}
      <Terminal.Click at={wide} />
      <Terminal.WaitForText text="Originating Round  Round 1" />
      <Terminal.WaitForText text="Codex · wide" />
      <Terminal.WaitForText text="END-WIDE-1771" />
      <Terminal.WaitForText text="SECOND-WIDE-1771 stays in the event." />
      <Terminal.Screenshot name="first-line-event-compact" />
      <Terminal.Key key="Escape" />
      <Terminal.WaitForText text={"[A] Wide " + "\u754c".repeat(29) + "\u2026"} focused={true} endOfLine={true} row={wide.row} />
    </XMD.Repl>
  </TempDir>
</Test>
