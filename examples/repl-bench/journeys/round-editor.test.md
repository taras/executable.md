<Cwd as="checkout" />
<Let as="receipt" value={"<Output>Receipt A17 reconciled. All three line items match.</Output>"} />

<Scenario title="Opening a new Round focuses its empty editor">
  <Given description="The prior Round contains a receipt.">
    <Let as="size" value={{columns:160,rows:36}} />
  </Given>
  <When description="Open its draft and try empty Submit.">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <XMD.Repl columns={size.columns} rows={size.rows}>
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text={receipt} />
            <Terminal.WaitForText text="Submit" as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text="1 ✓  ── HEAD" />
            <Terminal.WaitForText text="│  Output" />
            <Terminal.WaitForText text="Receipt A17 reconciled." />
            <Terminal.WaitForText text="│  All three line items" as="items" />
            <Terminal.WaitForText text="│  match." row={items.row + 1} />
            <Terminal.WaitForText text="+ New Round" as="newRound" />
            <Terminal.Click at={newRound} />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="> Discard" />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="> BINDINGS" />
            <Repl.Focus.Draft />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.WaitForText text="Submit" as="disabled" />
            <Terminal.Click at={disabled} />
            <Terminal.WaitForText text="Executable Markdown" />
            <Terminal.Screenshot name="observed" />
          </XMD.Repl>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="The editor keeps focus and empty Submit admits nothing.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <AssertStringIncludes actual={screen} expected="> New round draft" />
    <AssertStringIncludes actual={screen} expected="Executable Markdown" />
    <AssertStringIncludes actual={screen} expected="1 ✓  2 ✎" />
    <AssertFalse expr={screen.includes("Enter adds a line")} />
    <AssertFalse expr={screen.includes("✎ draft")} />
  </Then>
</Scenario>

<Scenario title="Enter inserts a line into the draft">
  <Given description="The editor has a first line.">
    <Let as="size" value={{columns:160,rows:36}} />
  </Given>
  <When description="Press Enter and type on the new line.">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <XMD.Repl columns={size.columns} rows={size.rows}>
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text="First line." />
            <Terminal.Key key="Enter" />
            <Terminal.Type text="Second line." />
            <Terminal.WaitForText text="│ Second line." />
            <Terminal.Screenshot name="observed" />
          </XMD.Repl>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="Both lines remain editable and History has no admissions.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <AssertStringIncludes actual={screen} expected="│ First line." />
    <AssertStringIncludes actual={screen} expected="│ Second line." />
    <AssertStringIncludes actual={screen} expected="HEAD · EMPTY" />
  </Then>
</Scenario>

<Scenario title="The draft actions form one right-aligned pair">
  <Given description="A populated editor is visible at wide size.">
    <Let as="size" value={{columns:160,rows:36}} />
  </Given>
  <When description="Inspect the action row immediately below the outline.">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <XMD.Repl columns={size.columns} rows={size.rows}>
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text="First line." />
            <Terminal.WaitForText text="└─" row={33} as="edge" />
            <Terminal.WaitForText text="Discard" row={edge.row+1} as="discard" />
            <Terminal.WaitForText text="Submit" at={{row:discard.row,column:discard.column+9}} />
            <Terminal.Screenshot name="observed" />
          </XMD.Repl>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="The right-aligned actions finish at the edge of the editor pane.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <AssertEquals actual={screen.split("\n").some(row => /Discard  Submit │/.test(row))} expected={true} />
    <File path={directory + "/observed.svg"} as="styles" />
    <AssertMatch actual={styles} expected={/fill="#cfe0ea">  Discard<\/tspan>/} />
    <AssertMatch actual={styles} expected={/fill="#e6ecf0"> Submit<\/tspan>/} />
  </Then>
</Scenario>

<Scenario title="Keyboard traversal follows the enabled actions">
  <Given description="Keyboard focus starts in a populated editor.">
    <Let as="size" value={{columns:160,rows:36}} />
  </Given>
  <When description="Traverse the enabled actions.">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <XMD.Repl columns={size.columns} rows={size.rows}>
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text="First line." />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="> Discard" />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text=">Submit" bold={true} />
            <Terminal.Screenshot name="observed" />
          </XMD.Repl>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="Submit has visible focus after Discard.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <AssertStringIncludes actual={screen} expected="Discard >Submit" />
  </Then>
</Scenario>

<Scenario title="Wide History identifies the draft and opens new work">
  <Given description="A receipt is selected at wide size.">
    <Let as="size" value={{columns:160,rows:36}} />
  </Given>
  <When description="Open its draft through History.">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <XMD.Repl columns={size.columns} rows={size.rows}>
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text={receipt} />
            <Terminal.WaitForText text="Submit" as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text="1 ✓  ── HEAD" />
            <Terminal.WaitForText text="│  Output" />
            <Terminal.WaitForText text="Receipt A17 reconciled." />
            <Terminal.WaitForText text="│  All three line items" as="items" />
            <Terminal.WaitForText text="│  match." row={items.row + 1} />
            <Terminal.WaitForText text="+ New Round" as="newRound" />
            <Terminal.Click at={newRound} />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Screenshot name="observed" />
          </XMD.Repl>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="History marks the draft and offers one opener at the right edge.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <AssertStringIncludes actual={screen} expected="1 ✓  2 ✎" />
    <AssertEquals actual={screen.trimEnd().endsWith("+ New Round")} expected={true} />
    <AssertEquals actual={screen.split("+ New Round").length === 2} expected={true} />
  </Then>
</Scenario>

<Scenario title="Resizing the open draft to 120×30 preserves editing">
  <Given description="The two-line draft has a mid-line caret at 160 columns.">
    <Let as="size" value={{columns:160,rows:36}} />
  </Given>
  <When description="Resize the same terminal to 120 columns and check the insertion point.">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <XMD.Repl columns={size.columns} rows={size.rows}>
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text={receipt} />
            <Terminal.WaitForText text="Submit" as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text="1 ✓  ── HEAD" />
            <Terminal.WaitForText text="│  Output" />
            <Terminal.WaitForText text="Receipt A17 reconciled." />
            <Terminal.WaitForText text="│  All three line items" as="items" />
            <Terminal.WaitForText text="│  match." row={items.row + 1} />
            <Terminal.WaitForText text="+ New Round" as="newRound" />
            <Terminal.Click at={newRound} />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text="First line." />
            <Terminal.Key key="Enter" />
            <Terminal.Type text="Second line." />
            <Terminal.WaitForText text="│ Second line." />
            <Terminal.Key key="ArrowLeft" />
            <Terminal.Type text="?" />
            <Terminal.WaitForText text="│ Second line?." />
            <Terminal.Key key="Backspace" />
            <Terminal.WaitForText text="│ Second line." />
            <Terminal.Resize columns={120} rows={30} />
            <Terminal.WaitForText text="Discard" row={29} />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text="!" />
            <Terminal.WaitForText text="│ Second line!." />
            <Terminal.Key key="Backspace" />
            <Terminal.WaitForText text="│ Second line." />
            <Terminal.Key key="Ctrl+G" />
            <Terminal.WaitForText text="move focus" />
            <Terminal.WaitForText text="[8]" present={false} />
            <Terminal.Key key="Escape" />
            <Terminal.WaitForText text="move focus" present={false} />
            <Terminal.Screenshot name="draft-120" />
          </XMD.Repl>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="The editor keeps the text, caret and focus at the new size.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/draft-120\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <AssertStringIncludes actual={screen} expected="> New round draft" />
    <AssertStringIncludes actual={screen} expected="│ First line." />
    <AssertStringIncludes actual={screen} expected="│ Second line." />
    <AssertFalse expr={screen.includes("[History]")} />
  </Then>
</Scenario>

<Scenario title="Resizing the open draft to 72×20 preserves editing">
  <Given description="The two-line draft has a mid-line caret at 120 columns.">
    <Let as="size" value={{columns:160,rows:36}} />
  </Given>
  <When description="Resize the same terminal to 72 columns and check the insertion point.">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <XMD.Repl columns={size.columns} rows={size.rows}>
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text={receipt} />
            <Terminal.WaitForText text="Submit" as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text="1 ✓  ── HEAD" />
            <Terminal.WaitForText text="│  Output" />
            <Terminal.WaitForText text="Receipt A17 reconciled." />
            <Terminal.WaitForText text="│  All three line items" as="items" />
            <Terminal.WaitForText text="│  match." row={items.row + 1} />
            <Terminal.WaitForText text="+ New Round" as="newRound" />
            <Terminal.Click at={newRound} />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text="First line." />
            <Terminal.Key key="Enter" />
            <Terminal.Type text="Second line." />
            <Terminal.WaitForText text="│ Second line." />
            <Terminal.Key key="ArrowLeft" />
            <Terminal.Type text="?" />
            <Terminal.WaitForText text="│ Second line?." />
            <Terminal.Key key="Backspace" />
            <Terminal.WaitForText text="│ Second line." />
            <Terminal.Resize columns={120} rows={30} />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Resize columns={72} rows={20} />
            <Terminal.WaitForText text="Discard" row={19} />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text="!" />
            <Terminal.WaitForText text="│ Second line!." />
            <Terminal.Key key="Backspace" />
            <Terminal.WaitForText text="│ Second line." />
            <Terminal.Key key="Ctrl+G" />
            <Terminal.WaitForText text="move focus" />
            <Terminal.WaitForText text="[8]" present={false} />
            <Terminal.Key key="Escape" />
            <Terminal.WaitForText text="move focus" present={false} />
            <Terminal.Screenshot name="draft-72" />
          </XMD.Repl>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="The editor keeps the text, caret and focus at the new size.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/draft-72\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <AssertStringIncludes actual={screen} expected="> New round draft" />
    <AssertStringIncludes actual={screen} expected="│ First line." />
    <AssertStringIncludes actual={screen} expected="│ Second line." />
    <AssertFalse expr={screen.includes("[History]")} />
  </Then>
</Scenario>

<Scenario title="Resizing the open draft to 160×36 preserves editing">
  <Given description="The two-line draft has a mid-line caret at 72 columns.">
    <Let as="size" value={{columns:160,rows:36}} />
  </Given>
  <When description="Resize the same terminal to 160 columns and check the insertion point.">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <XMD.Repl columns={size.columns} rows={size.rows}>
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text={receipt} />
            <Terminal.WaitForText text="Submit" as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text="1 ✓  ── HEAD" />
            <Terminal.WaitForText text="│  Output" />
            <Terminal.WaitForText text="Receipt A17 reconciled." />
            <Terminal.WaitForText text="│  All three line items" as="items" />
            <Terminal.WaitForText text="│  match." row={items.row + 1} />
            <Terminal.WaitForText text="+ New Round" as="newRound" />
            <Terminal.Click at={newRound} />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text="First line." />
            <Terminal.Key key="Enter" />
            <Terminal.Type text="Second line." />
            <Terminal.WaitForText text="│ Second line." />
            <Terminal.Key key="ArrowLeft" />
            <Terminal.Type text="?" />
            <Terminal.WaitForText text="│ Second line?." />
            <Terminal.Key key="Backspace" />
            <Terminal.WaitForText text="│ Second line." />
            <Terminal.Resize columns={72} rows={20} />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Resize columns={160} rows={36} />
            <Terminal.WaitForText text="Discard" row={34} />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text="!" />
            <Terminal.WaitForText text="│ Second line!." />
            <Terminal.Key key="Backspace" />
            <Terminal.WaitForText text="│ Second line." />
            <Terminal.Screenshot name="draft-160" />
          </XMD.Repl>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="The editor keeps the text, caret and focus at the new size.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/draft-160\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <AssertStringIncludes actual={screen} expected="> New round draft" />
    <AssertStringIncludes actual={screen} expected="│ First line." />
    <AssertStringIncludes actual={screen} expected="│ Second line." />
    <AssertStringIncludes actual={screen} expected="[History]" />
  </Then>
</Scenario>

<Scenario title="Discarding an empty draft returns directly to the prior Output">
  <Given description="Round 1 shows the receipt.">
    <Let as="size" value={{columns:160,rows:36}} />
  </Given>
  <When description="Discard its empty draft.">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <XMD.Repl columns={size.columns} rows={size.rows}>
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text={receipt} />
            <Terminal.WaitForText text="Submit" as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text="1 ✓  ── HEAD" />
            <Terminal.WaitForText text="│  Output" />
            <Terminal.WaitForText text="Receipt A17 reconciled." />
            <Terminal.WaitForText text="│  All three line items" as="items" />
            <Terminal.WaitForText text="│  match." row={items.row + 1} />
            <Terminal.WaitForText text="+ New Round" as="newRound" />
            <Terminal.Click at={newRound} />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.WaitForText text="Discard" as="discard" />
            <Terminal.Click at={discard} />
            <Terminal.WaitForText text="Entries › Entry 1" />
            <Terminal.WaitForText text="│  All three line items" as="items" />
            <Terminal.WaitForText text="│  match." row={items.row + 1} />
            <Terminal.Screenshot name="observed" />
          </XMD.Repl>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="The original receipt is selected without confirmation.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <AssertStringIncludes actual={screen} expected="Receipt A17 reconciled." />
    <AssertStringIncludes actual={screen} expected="│  match." />
    <AssertFalse expr={screen.includes("Discard this draft?")} />
    <AssertFalse expr={screen.includes("New round draft")} />
  </Then>
</Scenario>

<Scenario title="Discarding text asks before dropping the draft">
  <Given description="The receipt has a populated draft.">
    <Let as="size" value={{columns:160,rows:36}} />
  </Given>
  <When description="Request Discard.">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <XMD.Repl columns={size.columns} rows={size.rows}>
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text={receipt} />
            <Terminal.WaitForText text="Submit" as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text="1 ✓  ── HEAD" />
            <Terminal.WaitForText text="│  Output" />
            <Terminal.WaitForText text="Receipt A17 reconciled." />
            <Terminal.WaitForText text="│  All three line items" as="items" />
            <Terminal.WaitForText text="│  match." row={items.row + 1} />
            <Terminal.WaitForText text="+ New Round" as="newRound" />
            <Terminal.Click at={newRound} />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text="First line." />
            <Terminal.Key key="Enter" />
            <Terminal.Type text="Second line." />
            <Terminal.WaitForText text="│ Second line." />
            <Terminal.Key key="ArrowLeft" />
            <Terminal.Type text="?" />
            <Terminal.WaitForText text="│ Second line?." />
            <Terminal.Key key="Backspace" />
            <Terminal.WaitForText text="│ Second line." />
            <Terminal.WaitForText text="Discard" as="discard" />
            <Terminal.Click at={discard} />
            <Terminal.WaitForText text="> Keep editing" />
            <Terminal.Screenshot name="observed" />
          </XMD.Repl>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="Keep editing has initial focus and explicit Discard is available.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <Let as="rows" value={screen.split("\n").map(row => row.trim())} />
    <Let as="question" value={rows.indexOf("Discard this draft?")} />
    <AssertEquals actual={rows.slice(question, question + 3)} expected={["Discard this draft?", "> Keep editing", "Discard"]} />
  </Then>
</Scenario>

<Scenario title="Enter keeps the draft at its original caret">
  <Given description="A multiline draft has a mid-line caret.">
    <Let as="size" value={{columns:160,rows:36}} />
  </Given>
  <When description="Request Discard and press Enter.">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <XMD.Repl columns={size.columns} rows={size.rows}>
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text={receipt} />
            <Terminal.WaitForText text="Submit" as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text="1 ✓  ── HEAD" />
            <Terminal.WaitForText text="│  Output" />
            <Terminal.WaitForText text="Receipt A17 reconciled." />
            <Terminal.WaitForText text="│  All three line items" as="items" />
            <Terminal.WaitForText text="│  match." row={items.row + 1} />
            <Terminal.WaitForText text="+ New Round" as="newRound" />
            <Terminal.Click at={newRound} />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text="First line." />
            <Terminal.Key key="Enter" />
            <Terminal.Type text="Second line." />
            <Terminal.WaitForText text="│ Second line." />
            <Terminal.Key key="ArrowLeft" />
            <Terminal.Type text="?" />
            <Terminal.WaitForText text="│ Second line?." />
            <Terminal.Key key="Backspace" />
            <Terminal.WaitForText text="│ Second line." />
            <Terminal.WaitForText text="Discard" as="discard" />
            <Terminal.Click at={discard} />
            <Terminal.WaitForText text="> Keep editing" />
            <Terminal.Screenshot name="keep-Enter" />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text="!" />
            <Terminal.WaitForText text="│ Second line!." />
            <Terminal.Key key="Backspace" />
            <Terminal.WaitForText text="│ Second line." />
            <Terminal.Screenshot name="observed" />
          </XMD.Repl>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="The prompt closes with focus and the original text restored.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <AssertStringIncludes actual={screen} expected="> New round draft" />
    <AssertStringIncludes actual={screen} expected="│ First line." />
    <AssertStringIncludes actual={screen} expected="│ Second line." />
    <AssertFalse expr={screen.includes("Discard this draft?")} />
  </Then>
</Scenario>

<Scenario title="Escape keeps the draft at its original caret">
  <Given description="A multiline draft has a mid-line caret.">
    <Let as="size" value={{columns:160,rows:36}} />
  </Given>
  <When description="Request Discard and press Escape.">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <XMD.Repl columns={size.columns} rows={size.rows}>
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text={receipt} />
            <Terminal.WaitForText text="Submit" as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text="1 ✓  ── HEAD" />
            <Terminal.WaitForText text="│  Output" />
            <Terminal.WaitForText text="Receipt A17 reconciled." />
            <Terminal.WaitForText text="│  All three line items" as="items" />
            <Terminal.WaitForText text="│  match." row={items.row + 1} />
            <Terminal.WaitForText text="+ New Round" as="newRound" />
            <Terminal.Click at={newRound} />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text="First line." />
            <Terminal.Key key="Enter" />
            <Terminal.Type text="Second line." />
            <Terminal.WaitForText text="│ Second line." />
            <Terminal.Key key="ArrowLeft" />
            <Terminal.Type text="?" />
            <Terminal.WaitForText text="│ Second line?." />
            <Terminal.Key key="Backspace" />
            <Terminal.WaitForText text="│ Second line." />
            <Terminal.WaitForText text="Discard" as="discard" />
            <Terminal.Click at={discard} />
            <Terminal.WaitForText text="> Keep editing" />
            <Terminal.Screenshot name="keep-Escape" />
            <Terminal.Key key="Escape" />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text="!" />
            <Terminal.WaitForText text="│ Second line!." />
            <Terminal.Key key="Backspace" />
            <Terminal.WaitForText text="│ Second line." />
            <Terminal.Screenshot name="observed" />
          </XMD.Repl>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="The prompt closes with focus and the original text restored.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <AssertStringIncludes actual={screen} expected="> New round draft" />
    <AssertStringIncludes actual={screen} expected="│ First line." />
    <AssertStringIncludes actual={screen} expected="│ Second line." />
    <AssertFalse expr={screen.includes("Discard this draft?")} />
  </Then>
</Scenario>

<Scenario title="Explicit Discard restores the prior Round">
  <Given description="Round 1 has a populated draft.">
    <Let as="size" value={{columns:160,rows:36}} />
  </Given>
  <When description="Confirm Discard.">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <XMD.Repl columns={size.columns} rows={size.rows}>
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text={receipt} />
            <Terminal.WaitForText text="Submit" as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text="1 ✓  ── HEAD" />
            <Terminal.WaitForText text="│  Output" />
            <Terminal.WaitForText text="Receipt A17 reconciled." />
            <Terminal.WaitForText text="│  All three line items" as="items" />
            <Terminal.WaitForText text="│  match." row={items.row + 1} />
            <Terminal.WaitForText text="+ New Round" as="newRound" />
            <Terminal.Click at={newRound} />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text="First line." />
            <Terminal.Key key="Enter" />
            <Terminal.Type text="Second line." />
            <Terminal.WaitForText text="│ Second line." />
            <Terminal.Key key="ArrowLeft" />
            <Terminal.Type text="?" />
            <Terminal.WaitForText text="│ Second line?." />
            <Terminal.Key key="Backspace" />
            <Terminal.WaitForText text="│ Second line." />
            <Terminal.WaitForText text="Discard" as="discard" />
            <Terminal.Click at={discard} />
            <Terminal.WaitForText text="> Keep editing" />
            <Terminal.WaitForText text="> Keep editing" as="keep" />
            <Terminal.WaitForText text="Discard" row={keep.row + 1} as="confirm" />
            <Terminal.Click at={confirm} />
            <Terminal.WaitForText text="Entries › Entry 1" />
            <Terminal.WaitForText text="│  All three line items" as="items" />
            <Terminal.WaitForText text="│  match." row={items.row + 1} />
            <Terminal.Screenshot name="observed" />
          </XMD.Repl>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="The prior receipt is restored without admitting a Round.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <AssertStringIncludes actual={screen} expected="Entries › Entry 1" />
    <AssertStringIncludes actual={screen} expected="Receipt A17 reconciled." />
    <AssertStringIncludes actual={screen} expected="│  match." />
    <AssertStringIncludes actual={screen} expected="1 ✓  ── HEAD" />
  </Then>
</Scenario>

<Scenario title="A new draft after confirmed Discard opens empty">
  <Given description="A multiline draft was discarded.">
    <Let as="size" value={{columns:160,rows:36}} />
  </Given>
  <When description="Reopen the draft from the receipt.">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <XMD.Repl columns={size.columns} rows={size.rows}>
            <Terminal.Type text="unsent message witness" />
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text={receipt} />
            <Terminal.WaitForText text="Submit" as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text="1 ✓  ── HEAD" />
            <Terminal.WaitForText text="│  Output" />
            <Terminal.WaitForText text="Receipt A17 reconciled." />
            <Terminal.WaitForText text="│  All three line items" as="items" />
            <Terminal.WaitForText text="│  match." row={items.row + 1} />
            <Terminal.WaitForText text="+ New Round" as="newRound" />
            <Terminal.Click at={newRound} />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text="First line." />
            <Terminal.Key key="Enter" />
            <Terminal.Type text="Second line." />
            <Terminal.WaitForText text="│ Second line." />
            <Terminal.Key key="ArrowLeft" />
            <Terminal.Type text="?" />
            <Terminal.WaitForText text="│ Second line?." />
            <Terminal.Key key="Backspace" />
            <Terminal.WaitForText text="│ Second line." />
            <Terminal.WaitForText text="Discard" as="discard" />
            <Terminal.Click at={discard} />
            <Terminal.WaitForText text="> Keep editing" />
            <Terminal.WaitForText text="> Keep editing" as="keep" />
            <Terminal.WaitForText text="Discard" row={keep.row + 1} as="confirm" />
            <Terminal.Click at={confirm} />
            <Terminal.WaitForText text="Entries › Entry 1" />
            <Terminal.WaitForText text="+ New Round" as="again" />
            <Terminal.Click at={again} />
            <Terminal.WaitForText text="Executable Markdown" />
            <Terminal.Screenshot name="observed" />
          </XMD.Repl>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="The fresh draft is empty and the Sidekick message is preserved.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <AssertStringIncludes actual={screen} expected="Executable Markdown" />
    <AssertStringIncludes actual={screen} expected="unsent message witness" />
    <AssertFalse expr={screen.includes("First line.")} />
    <AssertFalse expr={screen.includes("Second line.")} />
  </Then>
</Scenario>

<Scenario title="Idle Submit by pointer admits one Round before Output">
  <Given description="A fresh session holds a receipt and a distinct gated tax document.">
    <Let as="size" value={{columns:160,rows:36}} />
  </Given>
  <When description="Activate Submit once by pointer and release the gate.">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <Let as="held" select="code">
              ````xmd
              ```sh silent exec
              printf 'tax\n' >> executions
              while [ ! -f release-tax ]; do sleep 0.1; done
              ```
              <Output>Tax check B42: the calculated tax is $4.20.</Output>
              ````
          </Let>
          <Dir path="components"><File path="HeldTax.md">{held}</File></Dir>
          <XMD.Repl columns={size.columns} rows={size.rows}>
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text={receipt} />
            <Terminal.WaitForText text="Submit" as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text="1 ✓  ── HEAD" />
            <Terminal.WaitForText text="│  Output" />
            <Terminal.WaitForText text="Receipt A17 reconciled." />
            <Terminal.WaitForText text="│  All three line items" as="items" />
            <Terminal.WaitForText text="│  match." row={items.row + 1} />
            <Terminal.WaitForText text="+ New Round" as="newRound" />
            <Terminal.Click at={newRound} />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text="<HeldTax />" />
            <Terminal.WaitForText text="Submit" as="send" />
            <Terminal.Click at={send} />
            <Terminal.WaitForText text="Round 2 · running" />
            <Terminal.WaitForText text="1 ✓  2 ⠋  ── HEAD" />
            <Terminal.WaitForText text="│  Output" present={false} />
            <Terminal.WaitForText text="New round draft" present={false} />
            <Terminal.WaitForText text="Tax check B42" present={false} />
            <Terminal.Screenshot name="held-before-output" />
            <File path="release-tax">release</File>
            <Terminal.WaitForText text="1 ✓  2 ✓  ── HEAD" />
            <Terminal.WaitForText text="Entries › Entry 2" />
            <Terminal.WaitForText text="│  Output" as="tax" />
            <Terminal.WaitForText text="Tax check B42" row={tax.row+1} />
            <Terminal.WaitForText text="calculated tax is $4.20." row={tax.row+2} />
            <Terminal.WaitForText text="Receipt A17" present={false} />
            <Terminal.Screenshot name="released-output" />
            <File path="executions" as="executions" />
            <AssertEquals actual={executions} expected={"tax\n"} />
            <Terminal.WaitForText text="Entries › Entry 2" as="entries" />
            <Terminal.Click at={entries} />
            <Terminal.WaitForText text="1. [ok] entry-1" as="firstRound" />
            <Terminal.Click at={firstRound} />
            <Terminal.WaitForText text="Entries › Entry 1" />
            <Terminal.WaitForText text="│  All three line items" as="items" />
            <Terminal.WaitForText text="│  match." row={items.row + 1} />
            <Terminal.Screenshot name="observed" />
          </XMD.Repl>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="The prior receipt remains separate from the one tax execution.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <AssertStringIncludes actual={screen} expected="Entries › Entry 1" />
    <AssertStringIncludes actual={screen} expected="Receipt A17 reconciled." />
    <AssertStringIncludes actual={screen} expected="│  match." />
    <AssertFalse expr={screen.includes("Tax check B42")} />
    <AssertStringIncludes actual={screen} expected="1 ✓  2 ✓" />
  </Then>
</Scenario>

<Scenario title="Idle Submit by keyboard admits one Round before Output">
  <Given description="A fresh session holds a receipt and a distinct gated tax document.">
    <Let as="size" value={{columns:160,rows:36}} />
  </Given>
  <When description="Activate Submit once by keyboard and release the gate.">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <Let as="held" select="code">
              ````xmd
              ```sh silent exec
              printf 'tax\n' >> executions
              while [ ! -f release-tax ]; do sleep 0.1; done
              ```
              <Output>Tax check B42: the calculated tax is $4.20.</Output>
              ````
          </Let>
          <Dir path="components"><File path="HeldTax.md">{held}</File></Dir>
          <XMD.Repl columns={size.columns} rows={size.rows}>
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text={receipt} />
            <Terminal.WaitForText text="Submit" as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text="1 ✓  ── HEAD" />
            <Terminal.WaitForText text="│  Output" />
            <Terminal.WaitForText text="Receipt A17 reconciled." />
            <Terminal.WaitForText text="│  All three line items" as="items" />
            <Terminal.WaitForText text="│  match." row={items.row + 1} />
            <Terminal.WaitForText text="+ New Round" as="newRound" />
            <Terminal.Click at={newRound} />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text="<HeldTax />" />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="> Discard" />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text=">Submit" />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="Round 2 · running" />
            <Terminal.WaitForText text="1 ✓  2 ⠋  ── HEAD" />
            <Terminal.WaitForText text="│  Output" present={false} />
            <Terminal.WaitForText text="New round draft" present={false} />
            <Terminal.WaitForText text="Tax check B42" present={false} />
            <Terminal.Screenshot name="held-before-output" />
            <File path="release-tax">release</File>
            <Terminal.WaitForText text="1 ✓  2 ✓  ── HEAD" />
            <Terminal.WaitForText text="Entries › Entry 2" />
            <Terminal.WaitForText text="│  Output" as="tax" />
            <Terminal.WaitForText text="Tax check B42" row={tax.row+1} />
            <Terminal.WaitForText text="calculated tax is $4.20." row={tax.row+2} />
            <Terminal.WaitForText text="Receipt A17" present={false} />
            <Terminal.Screenshot name="released-output" />
            <File path="executions" as="executions" />
            <AssertEquals actual={executions} expected={"tax\n"} />
            <Terminal.WaitForText text="Entries › Entry 2" as="entries" />
            <Terminal.Click at={entries} />
            <Terminal.WaitForText text="1. [ok] entry-1" as="firstRound" />
            <Terminal.Click at={firstRound} />
            <Terminal.WaitForText text="Entries › Entry 1" />
            <Terminal.WaitForText text="│  All three line items" as="items" />
            <Terminal.WaitForText text="│  match." row={items.row + 1} />
            <Terminal.Screenshot name="observed" />
          </XMD.Repl>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="The prior receipt remains separate from the one tax execution.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <AssertStringIncludes actual={screen} expected="Entries › Entry 1" />
    <AssertStringIncludes actual={screen} expected="Receipt A17 reconciled." />
    <AssertStringIncludes actual={screen} expected="│  match." />
    <AssertFalse expr={screen.includes("Tax check B42")} />
    <AssertStringIncludes actual={screen} expected="1 ✓  2 ✓" />
  </Then>
</Scenario>

<Scenario title="Released work displays Output on the admitted Round">
  <Given description="A fresh session holds a receipt and a distinct gated tax document.">
    <Let as="size" value={{columns:160,rows:36}} />
  </Given>
  <When description="Release the held tax calculation.">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <Let as="held" select="code">
              ````xmd
              ```sh silent exec
              printf 'tax\n' >> executions
              while [ ! -f release-tax ]; do sleep 0.1; done
              ```
              <Output>Tax check B42: the calculated tax is $4.20.</Output>
              ````
          </Let>
          <Dir path="components"><File path="HeldTax.md">{held}</File></Dir>
          <XMD.Repl columns={size.columns} rows={size.rows}>
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text={receipt} />
            <Terminal.WaitForText text="Submit" as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text="1 ✓  ── HEAD" />
            <Terminal.WaitForText text="│  Output" />
            <Terminal.WaitForText text="Receipt A17 reconciled." />
            <Terminal.WaitForText text="│  All three line items" as="items" />
            <Terminal.WaitForText text="│  match." row={items.row + 1} />
            <Terminal.WaitForText text="+ New Round" as="newRound" />
            <Terminal.Click at={newRound} />
            <Terminal.WaitForText text="> New round draft" />
            <Terminal.Type text="<HeldTax />" />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="> Discard" />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text=">Submit" />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="Round 2 · running" />
            <Terminal.WaitForText text="1 ✓  2 ⠋  ── HEAD" />
            <Terminal.WaitForText text="│  Output" present={false} />
            <Terminal.WaitForText text="New round draft" present={false} />
            <Terminal.WaitForText text="Tax check B42" present={false} />
            <Terminal.Screenshot name="held-before-output" />
            <File path="release-tax">release</File>
            <Terminal.WaitForText text="1 ✓  2 ✓  ── HEAD" />
            <Terminal.WaitForText text="Entries › Entry 2" />
            <Terminal.WaitForText text="│  Output" as="tax" />
            <Terminal.WaitForText text="Tax check B42" row={tax.row+1} />
            <Terminal.WaitForText text="calculated tax is $4.20." row={tax.row+2} />
            <Terminal.WaitForText text="Receipt A17" present={false} />
            <Terminal.Screenshot name="released-output" />
            <File path="executions" as="executions" />
            <AssertEquals actual={executions} expected={"tax\n"} />
            <Terminal.WaitForText text="Entries › Entry 2" as="entries" />
            <Terminal.Click at={entries} />
            <Terminal.WaitForText text="1. [ok] entry-1" as="firstRound" />
            <Terminal.Click at={firstRound} />
            <Terminal.WaitForText text="Entries › Entry 1" />
            <Terminal.WaitForText text="│  All three line items" as="items" />
            <Terminal.WaitForText text="│  match." row={items.row + 1} />
            <Terminal.Screenshot name="observed" />
          </XMD.Repl>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="The prior receipt remains separate from the one tax execution.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <AssertStringIncludes actual={screen} expected="Entries › Entry 1" />
    <AssertStringIncludes actual={screen} expected="Receipt A17 reconciled." />
    <AssertStringIncludes actual={screen} expected="│  match." />
    <AssertFalse expr={screen.includes("Tax check B42")} />
    <AssertStringIncludes actual={screen} expected="1 ✓  2 ✓" />
  </Then>
</Scenario>
