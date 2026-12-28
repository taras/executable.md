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
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.Type text={receipt} />
            <Terminal.WaitForText text="Submit" as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text="1 ✓" />
            <Terminal.WaitForText text="Receipt A17 reconciled. All three line items" as="items" />
            <Terminal.WaitForText text="match." at={{row:items.row+1,column:items.column}} />
            <Terminal.WaitForText text="+ New Round" as="newRound" />
            <Terminal.Click at={newRound} />
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="Discard" focused={true} />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="Bindings" focused={true} />
            <Repl.Focus.Draft />
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.WaitForText text="Submit" as="disabled" />
            <Terminal.Click at={disabled} />
            <Terminal.WaitForText text="Executable Markdown" />
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.Screenshot name="observed" />
          </XMD.Repl>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="The editor keeps focus and empty Submit admits nothing.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <AssertStringIncludes actual={screen} expected="New round draft" />
    <AssertStringIncludes actual={screen} expected="Executable Markdown" />
    <AssertStringIncludes actual={screen} expected="1 ✓" />
    <AssertFalse expr={screen.includes("Enter adds a line")} />
    <AssertFalse expr={screen.includes("✎")} />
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
            <Terminal.WaitForText text="New round draft" focused={true} />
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
  <Then description="Both lines remain editable and the timeline has no number before a Round is admitted.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <AssertStringIncludes actual={screen} expected="│ First line." />
    <AssertStringIncludes actual={screen} expected="│ Second line." />
    <AssertEquals actual={screen.split("\n").at(size.rows - 1).trim()} expected="" />
  </Then>
</Scenario>

<Scenario title="The draft actions form one right-aligned group">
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
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.Type text="First line." />
            <Terminal.WaitForText text="└─" at={{row:32,column:38}} as="edge" />
            <Terminal.WaitForText text="Discard" row={edge.row+1} as="discard" />
            <Terminal.WaitForText text="Submit" at={{row:discard.row,column:discard.column+10}} />
            <Terminal.WaitForText text="Format" at={{row:discard.row,column:discard.column-9}} />
            <Terminal.Screenshot name="observed" />
          </XMD.Repl>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="The right-aligned actions finish at the edge of the editor pane.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <AssertEquals actual={screen.split("\n").some(row => /Format   Discard   Submit  │/.test(row))} expected={true} />
    <File path={directory + "/observed.svg"} as="styles" />
    <AssertMatch actual={styles} expected={/fill="#e6ecf0">Discard<\/tspan>/} />
    <AssertMatch actual={styles} expected={/fill="#7fd3e8">Submit<\/tspan>/} />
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
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.Type text="First line." />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="Discard" focused={true} />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="Submit" focused={true} bold={true} />
            <Terminal.Screenshot name="observed" />
          </XMD.Repl>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="Submit has visible focus after Discard.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <AssertStringIncludes actual={screen} expected="Discard   Submit" />
    <File path={directory + "/observed.svg"} as="styles" />
    <AssertMatch actual={styles} expected={/fill="#0b0d0f" font-weight="bold">Submit<\/tspan>/} />
  </Then>
</Scenario>

<Scenario title="The timeline numbers the draft after the newest Round">
  <Given description="A receipt is selected at wide size.">
    <Let as="size" value={{columns:160,rows:36}} />
  </Given>
  <When description="Open a new Round.">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <XMD.Repl columns={size.columns} rows={size.rows}>
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.Type text={receipt} />
            <Terminal.WaitForText text="Submit" as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text="1 ✓" />
            <Terminal.WaitForText text="Receipt A17 reconciled. All three line items" as="items" />
            <Terminal.WaitForText text="match." at={{row:items.row+1,column:items.column}} />
            <Terminal.WaitForText text="+ New Round" as="newRound" />
            <Terminal.Click at={newRound} />
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.Screenshot name="observed" />
          </XMD.Repl>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="The timeline holds only the Round's number, and nothing on the screen opens another draft.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <AssertStringIncludes actual={screen} expected="1 ✓" />
    <AssertMatch actual={screen.trimEnd().split("\n").at(-1)} expected={/^\s*1 ✓$/} />
    <AssertFalse expr={screen.includes("+ New Round")} />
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
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.Type text={receipt} />
            <Terminal.WaitForText text="Submit" as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text="1 ✓" />
            <Terminal.WaitForText text="Receipt A17 reconciled. All three line items" as="items" />
            <Terminal.WaitForText text="match." at={{row:items.row+1,column:items.column}} />
            <Terminal.WaitForText text="+ New Round" as="newRound" />
            <Terminal.Click at={newRound} />
            <Terminal.WaitForText text="New round draft" focused={true} />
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
            <Terminal.WaitForText text="Discard" row={27} />
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.Type text="!" />
            <Terminal.WaitForText text="│ Second line!." />
            <Terminal.Key key="Backspace" />
            <Terminal.WaitForText text="│ Second line." />
            <Terminal.Key key="Ctrl+G" />
            <Terminal.WaitForText text="move focus" />
            <Terminal.WaitForText text=" 3 " bold={true} />
            <Terminal.Key key="Escape" />
            <Terminal.WaitForText text="move focus" present={false} />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="Discard" focused={true} />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="Submit" focused={true} bold={true} />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="Bindings" focused={true} />
            <Repl.Focus.Message />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="1 ✓" focused={true} row={29} />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="XMD REPL" focused={true} row={0} />
            <Terminal.WaitForText text="New round draft" />
            <Terminal.Screenshot name="draft-120" />
          </XMD.Repl>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="Tab reaches Bindings after Submit, and the timeline and XMD REPL after Message. The draft stays open.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/draft-120\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <AssertFalse expr={screen.includes("[exit]")} />
    <AssertStringIncludes actual={screen} expected="│ First line." />
    <AssertStringIncludes actual={screen} expected="│ Second line." />
    <AssertEquals actual={screen.trimEnd().split("\n").at(-1).trim()} expected="1 ✓" />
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
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.Type text={receipt} />
            <Terminal.WaitForText text="Submit" as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text="1 ✓" />
            <Terminal.WaitForText text="Receipt A17 reconciled. All three line items" as="items" />
            <Terminal.WaitForText text="match." at={{row:items.row+1,column:items.column}} />
            <Terminal.WaitForText text="+ New Round" as="newRound" />
            <Terminal.Click at={newRound} />
            <Terminal.WaitForText text="New round draft" focused={true} />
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
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.Resize columns={72} rows={20} />
            <Terminal.WaitForText text="Discard" row={17} />
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.Type text="!" />
            <Terminal.WaitForText text="│ Second line!." />
            <Terminal.Key key="Backspace" />
            <Terminal.WaitForText text="│ Second line." />
            <Terminal.Key key="Ctrl+G" />
            <Terminal.WaitForText text=" 3 " bold={true} />
            <Terminal.Key key="Escape" />
            <Terminal.WaitForText text=" 3 " bold={true} present={false} />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="Discard" focused={true} />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="Submit" focused={true} bold={true} />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="1 ✓" focused={true} row={19} />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="XMD REPL" focused={true} row={0} />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="Sessions" focused={true} row={0} />
            <Terminal.WaitForText text="New round draft" />
            <Terminal.Screenshot name="draft-72" />
          </XMD.Repl>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="Tab reaches the timeline after Submit, then XMD REPL and Sessions on the surface bar. The draft stays open.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/draft-72\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <AssertStringIncludes actual={screen} expected="XMD REPL" />
    <AssertStringIncludes actual={screen} expected="│ First line." />
    <AssertStringIncludes actual={screen} expected="│ Second line." />
    <AssertEquals actual={screen.trimEnd().split("\n").at(-1).trim()} expected="1 ✓" />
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
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.Type text={receipt} />
            <Terminal.WaitForText text="Submit" as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text="1 ✓" />
            <Terminal.WaitForText text="Receipt A17 reconciled. All three line items" as="items" />
            <Terminal.WaitForText text="match." at={{row:items.row+1,column:items.column}} />
            <Terminal.WaitForText text="+ New Round" as="newRound" />
            <Terminal.Click at={newRound} />
            <Terminal.WaitForText text="New round draft" focused={true} />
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
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.Resize columns={160} rows={36} />
            <Terminal.WaitForText text="Discard" row={33} />
            <Terminal.WaitForText text="New round draft" focused={true} />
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
    <AssertStringIncludes actual={screen} expected="New round draft" />
    <AssertStringIncludes actual={screen} expected="│ First line." />
    <AssertStringIncludes actual={screen} expected="│ Second line." />
    <AssertEquals actual={screen.trimEnd().split("\n").at(-1).trim()} expected="1 ✓" />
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
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.Type text={receipt} />
            <Terminal.WaitForText text="Submit" as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text="1 ✓" />
            <Terminal.WaitForText text="Receipt A17 reconciled. All three line items" as="items" />
            <Terminal.WaitForText text="match." at={{row:items.row+1,column:items.column}} />
            <Terminal.WaitForText text="+ New Round" as="newRound" />
            <Terminal.Click at={newRound} />
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.WaitForText text="Discard" as="discard" />
            <Terminal.Click at={discard} />
            <Terminal.WaitForText text="Round 1" row={2} />
            <Terminal.WaitForText text="Receipt A17 reconciled. All three line items" as="items" />
            <Terminal.WaitForText text="match." at={{row:items.row+1,column:items.column}} />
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
    <AssertStringIncludes actual={screen} expected="match." />
    <AssertFalse expr={screen.includes("Discard draft?")} />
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
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.Type text={receipt} />
            <Terminal.WaitForText text="Submit" as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text="1 ✓" />
            <Terminal.WaitForText text="Receipt A17 reconciled. All three line items" as="items" />
            <Terminal.WaitForText text="match." at={{row:items.row+1,column:items.column}} />
            <Terminal.WaitForText text="+ New Round" as="newRound" />
            <Terminal.Click at={newRound} />
            <Terminal.WaitForText text="New round draft" focused={true} />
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
            <Terminal.WaitForText text="Cancel" focused={true} />
            <Terminal.Screenshot name="observed" />
          </XMD.Repl>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="The question starts the action row, Cancel and Discard end it, and the draft stays in view.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <Let as="row" value={screen.split("\n").find(one => one.includes("Discard draft?"))} />
    <AssertEquals actual={/Discard draft\? +Cancel +Discard\b/.test(row)} expected={true} />
    <AssertStringIncludes actual={screen} expected="│ First line." />
    <AssertStringIncludes actual={screen} expected="│ Second line." />
    <AssertFalse expr={screen.includes("Submit")} />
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
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.Type text={receipt} />
            <Terminal.WaitForText text="Submit" as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text="1 ✓" />
            <Terminal.WaitForText text="Receipt A17 reconciled. All three line items" as="items" />
            <Terminal.WaitForText text="match." at={{row:items.row+1,column:items.column}} />
            <Terminal.WaitForText text="+ New Round" as="newRound" />
            <Terminal.Click at={newRound} />
            <Terminal.WaitForText text="New round draft" focused={true} />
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
            <Terminal.WaitForText text="Cancel" focused={true} />
            <Terminal.Screenshot name="keep-Enter" />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="New round draft" focused={true} />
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
    <AssertStringIncludes actual={screen} expected="New round draft" />
    <AssertStringIncludes actual={screen} expected="│ First line." />
    <AssertStringIncludes actual={screen} expected="│ Second line." />
    <AssertFalse expr={screen.includes("Discard draft?")} />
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
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.Type text={receipt} />
            <Terminal.WaitForText text="Submit" as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text="1 ✓" />
            <Terminal.WaitForText text="Receipt A17 reconciled. All three line items" as="items" />
            <Terminal.WaitForText text="match." at={{row:items.row+1,column:items.column}} />
            <Terminal.WaitForText text="+ New Round" as="newRound" />
            <Terminal.Click at={newRound} />
            <Terminal.WaitForText text="New round draft" focused={true} />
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
            <Terminal.WaitForText text="Cancel" focused={true} />
            <Terminal.Screenshot name="keep-Escape" />
            <Terminal.Key key="Escape" />
            <Terminal.WaitForText text="New round draft" focused={true} />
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
    <AssertStringIncludes actual={screen} expected="New round draft" />
    <AssertStringIncludes actual={screen} expected="│ First line." />
    <AssertStringIncludes actual={screen} expected="│ Second line." />
    <AssertFalse expr={screen.includes("Discard draft?")} />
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
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.Type text={receipt} />
            <Terminal.WaitForText text="Submit" as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text="1 ✓" />
            <Terminal.WaitForText text="Receipt A17 reconciled. All three line items" as="items" />
            <Terminal.WaitForText text="match." at={{row:items.row+1,column:items.column}} />
            <Terminal.WaitForText text="+ New Round" as="newRound" />
            <Terminal.Click at={newRound} />
            <Terminal.WaitForText text="New round draft" focused={true} />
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
            <Terminal.WaitForText text="Cancel" focused={true} as="cancel" />
            <Terminal.WaitForText text="Discard" row={cancel.row} column={cancel.column + 9} as="confirm" />
            <Terminal.Click at={confirm} />
            <Terminal.WaitForText text="Round 1" row={2} />
            <Terminal.WaitForText text="Receipt A17 reconciled. All three line items" as="items" />
            <Terminal.WaitForText text="match." at={{row:items.row+1,column:items.column}} />
            <Terminal.Screenshot name="observed" />
          </XMD.Repl>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="The prior receipt is restored without admitting a Round.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <AssertStringIncludes actual={screen} expected="Round 1" />
    <AssertStringIncludes actual={screen} expected="Receipt A17 reconciled." />
    <AssertStringIncludes actual={screen} expected="match." />
    <AssertStringIncludes actual={screen} expected="1 ✓" />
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
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.Type text={receipt} />
            <Terminal.WaitForText text="Submit" as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text="1 ✓" />
            <Terminal.WaitForText text="Receipt A17 reconciled. All three line items" as="items" />
            <Terminal.WaitForText text="match." at={{row:items.row+1,column:items.column}} />
            <Terminal.WaitForText text="+ New Round" as="newRound" />
            <Terminal.Click at={newRound} />
            <Terminal.WaitForText text="New round draft" focused={true} />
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
            <Terminal.WaitForText text="Cancel" focused={true} as="cancel" />
            <Terminal.WaitForText text="Discard" row={cancel.row} column={cancel.column + 9} as="confirm" />
            <Terminal.Click at={confirm} />
            <Terminal.WaitForText text="Round 1" row={2} />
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

<Scenario title="At 72×20 the question shares the action row and a double-click asks once">
  <Given description="Round 1 has a two-line draft with a mid-line caret.">
    <Let as="size" value={{columns:160,rows:36}} />
  </Given>
  <When description="At 72×20, answer by keyboard, double-click Discard, then press in the text.">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <XMD.Repl columns={size.columns} rows={size.rows}>
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.Type text={receipt} />
            <Terminal.WaitForText text="Submit" as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text="1 ✓" />
            <Terminal.WaitForText text="+ New Round" as="newRound" />
            <Terminal.Click at={newRound} />
            <Terminal.WaitForText text="New round draft" focused={true} />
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
            <Terminal.WaitForText text="Discard" row={17} as="discard" />
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="Discard" focused={true} />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="Cancel" focused={true} as="cancel" />
            <Terminal.WaitForText text="Discard draft?" row={cancel.row} />
            <Terminal.WaitForText text="Discard" row={cancel.row} column={cancel.column + 9} />
            <Terminal.WaitForText text="│ First line." />
            <Terminal.WaitForText text="│ Second line." />
            <Terminal.Screenshot name="asked-72" />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.Type text="!" />
            <Terminal.WaitForText text="│ Second line!." />
            <Terminal.Key key="Backspace" />
            <Terminal.WaitForText text="│ Second line." />
            <Terminal.Click at={discard} />
            <Terminal.WaitForText text="Cancel" focused={true} />
            <Terminal.Click at={discard} />
            <Terminal.Key key="ArrowRight" />
            <Terminal.WaitForText text="Discard" row={cancel.row} column={cancel.column + 9} focused={true} />
            <Terminal.Key key="Escape" />
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.WaitForText text="Discard draft?" present={false} />
            <Terminal.Click at={discard} />
            <Terminal.WaitForText text="Cancel" focused={true} />
            <Terminal.WaitForText text="Second line." as="second" />
            <Terminal.Click at={second} />
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.WaitForText text="Discard draft?" present={false} />
            <Terminal.Type text="Y" />
            <Terminal.WaitForText text="│ YSecond line." />
            <Terminal.Screenshot name="observed" />
          </XMD.Repl>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="Cancel first, the second press of the double-click ignored, and the press in the text placed the caret.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <AssertStringIncludes actual={screen} expected="│ First line." />
    <AssertStringIncludes actual={screen} expected="│ YSecond line." />
    <AssertFalse expr={screen.includes("Discard draft?")} />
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
              <Output><File path="tax-result.md" /></Output>
              ````
          </Let>
          <Dir path="components"><File path="HeldTax.md">{held}</File></Dir>
          <File path="tax-result.md">Tax check B42: the calculated tax is $4.20.</File>
          <XMD.Repl columns={size.columns} rows={size.rows}>
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.Type text={receipt} />
            <Terminal.WaitForText text="Submit" as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text="1 ✓" />
            <Terminal.WaitForText text="Receipt A17 reconciled. All three line items" as="items" />
            <Terminal.WaitForText text="match." at={{row:items.row+1,column:items.column}} />
            <Terminal.WaitForText text="+ New Round" as="newRound" />
            <Terminal.Click at={newRound} />
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.Type text="<HeldTax />" />
            <Terminal.WaitForText text="Submit" as="send" />
            <Terminal.Click at={send} />
            <Terminal.WaitForText text="Round 2 · running" />
            <Terminal.WaitForText text="2 ⠋" />
            <Terminal.WaitForText text="Source" present={false} />
            <Terminal.WaitForText text="New round draft" present={false} />
            <Terminal.WaitForText text="Tax check B42" present={false} />
            <Terminal.Screenshot name="held-before-output" />
            <File path="release-tax">release</File>
            <Terminal.WaitForText text="2 ✓" />
            <Terminal.WaitForText text="Round 2" row={2} />
            <Terminal.WaitForText text="Output ─" as="tax" />
            <Terminal.WaitForText text="Tax check B42: the calculated tax is $4.20." as="renderedTax" />
            <AssertEquals actual={renderedTax.row > tax.row} expected={true} />
            <Terminal.WaitForText text="Receipt A17" present={false} />
            <Terminal.Screenshot name="released-output" />
            <File path="executions" as="executions" />
            <AssertEquals actual={executions} expected={"tax\n"} />
            <Terminal.WaitForText text="1 ✓" as="firstRound" />
            <Terminal.Click at={firstRound} />
            <Terminal.WaitForText text="Round 1" row={2} />
            <Terminal.WaitForText text="Output ─" />
            <Terminal.WaitForText text="Receipt A17 reconciled. All three line items" as="items" />
            <Terminal.WaitForText text="match." at={{row:items.row+1,column:items.column}} />
            <Terminal.Screenshot name="observed" />
          </XMD.Repl>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="The prior receipt remains separate from the one tax execution.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <AssertStringIncludes actual={screen} expected="Round 1" />
    <AssertStringIncludes actual={screen} expected="Receipt A17 reconciled." />
    <AssertStringIncludes actual={screen} expected="match." />
    <AssertFalse expr={screen.includes("Tax check B42")} />
    <AssertStringIncludes actual={screen} expected="1 ✓" />
    <AssertStringIncludes actual={screen} expected="2 ✓" />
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
              <Output><File path="tax-result.md" /></Output>
              ````
          </Let>
          <Dir path="components"><File path="HeldTax.md">{held}</File></Dir>
          <File path="tax-result.md">Tax check B42: the calculated tax is $4.20.</File>
          <XMD.Repl columns={size.columns} rows={size.rows}>
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.Type text={receipt} />
            <Terminal.WaitForText text="Submit" as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text="1 ✓" />
            <Terminal.WaitForText text="Receipt A17 reconciled. All three line items" as="items" />
            <Terminal.WaitForText text="match." at={{row:items.row+1,column:items.column}} />
            <Terminal.WaitForText text="+ New Round" as="newRound" />
            <Terminal.Click at={newRound} />
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.Type text="<HeldTax />" />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="Discard" focused={true} />
            <Terminal.Key key="Tab" />
            <Terminal.WaitForText text="Submit" focused={true} />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="Round 2 · running" />
            <Terminal.WaitForText text="2 ⠋" />
            <Terminal.WaitForText text="Source" present={false} />
            <Terminal.WaitForText text="New round draft" present={false} />
            <Terminal.WaitForText text="Tax check B42" present={false} />
            <Terminal.Screenshot name="held-before-output" />
            <File path="release-tax">release</File>
            <Terminal.WaitForText text="2 ✓" />
            <Terminal.WaitForText text="Round 2" row={2} />
            <Terminal.WaitForText text="Output ─" as="tax" />
            <Terminal.WaitForText text="Tax check B42: the calculated tax is $4.20." as="renderedTax" />
            <AssertEquals actual={renderedTax.row > tax.row} expected={true} />
            <Terminal.WaitForText text="Receipt A17" present={false} />
            <Terminal.Screenshot name="released-output" />
            <File path="executions" as="executions" />
            <AssertEquals actual={executions} expected={"tax\n"} />
            <Terminal.WaitForText text="1 ✓" as="firstRound" />
            <Terminal.Click at={firstRound} />
            <Terminal.WaitForText text="Round 1" row={2} />
            <Terminal.WaitForText text="Output ─" />
            <Terminal.WaitForText text="Receipt A17 reconciled. All three line items" as="items" />
            <Terminal.WaitForText text="match." at={{row:items.row+1,column:items.column}} />
            <Terminal.Screenshot name="observed" />
          </XMD.Repl>
        </TempDir>
      </XMD.Build>
    </Let>
  </When>
  <Then description="The prior receipt remains separate from the one tax execution.">
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/observed\.svg/)[1]} />
    <File path={directory + "/screen.txt"} as="screen" />
    <AssertStringIncludes actual={screen} expected="Round 1" />
    <AssertStringIncludes actual={screen} expected="Receipt A17 reconciled." />
    <AssertStringIncludes actual={screen} expected="match." />
    <AssertFalse expr={screen.includes("Tax check B42")} />
    <AssertStringIncludes actual={screen} expected="1 ✓" />
    <AssertStringIncludes actual={screen} expected="2 ✓" />
  </Then>
</Scenario>

## Format an open draft

<Let as="nested" value={"<Agent>\n<Session>\n<Prompt>Review parcel A17.</Prompt>\n</Session>\n</Agent>"} />

<Test name="Format a nested draft explicitly without admitting a Round" timeout="120s">
  <TempDir>
    <XMD.Build checkout={checkout}>
      <Each in={[[160,36],[72,20]]} let="size">
        <XMD.Repl columns={size[0]} rows={size[1]} waitTimeout="15s">
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="New round draft" focused={true} />
          <Terminal.Type text={nested} />
          <Terminal.WaitForText text="│ <Prompt>Review parcel A17." />
          <Terminal.Screenshot name={"editable-nested-draft-" + size[0]} />
          <Terminal.WaitForText text="Discard" as="discard" />
          <Terminal.WaitForText text="Format" row={discard.row} as="format" />
          <Terminal.Click at={format} />
          <Terminal.WaitForText text={"│     <Prompt>Review parcel A17."} />
          <Terminal.WaitForText text="New round draft" focused={true} />
          <Terminal.WaitForText text="Undo format" row={discard.row} />
          <Terminal.WaitForText text="● Round" present={false} />
          <Terminal.WaitForText text={size[0] === 72 ? "XMD REPL" : "XMD REPL    ←  →"} row={0} endOfLine={size[0] !== 72} />
          <Terminal.WaitForText text="✎" present={false} />
          <Terminal.Screenshot name={"formatted-nested-draft-" + size[0]} />
        </XMD.Repl>
      </Each>
    </XMD.Build>
  </TempDir>
</Test>

<Test name="Highlight an incomplete draft before formatting" timeout="90s">
  <Each in={[[160,36],[72,20]]} let="size">
    <Let as="captures">
      <XMD.Build checkout={checkout}>
        <TempDir>
          <XMD.Repl columns={size[0]} rows={size[1]} waitTimeout="15s">
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="New round draft" focused={true} />
            <Terminal.WaitForText text="Discard" as="discard" />
            <Terminal.WaitForText text="Format" row={discard.row} as="empty" />
            <Terminal.Click at={empty} />
            <Terminal.WaitForText text="Executable Markdown" />
            <Terminal.Type text={"<Agent\nname=\"codex\""} />
            <Terminal.WaitForText text={"│ name=\"codex\""} />
            <Terminal.WaitForText text="│ <Agent" />
            <Terminal.Screenshot name={"incomplete-draft-" + size[0]} />
            <Terminal.WaitForText text="Format" row={discard.row} as="format" />
            <Terminal.Click at={format} />
            <Terminal.WaitForText text="Format: " />
            <Terminal.WaitForText text="│ <Agent" />
            <Terminal.WaitForText text={"│ name=\"codex\""} />
            <Terminal.WaitForText text="Undo" present={false} />
            <Terminal.Screenshot name={"format-refused-" + size[0]} />
          </XMD.Repl>
        </TempDir>
      </XMD.Build>
    </Let>
    <Let as="directory" value={captures.match(/(\.bench\/[^/\s]+)\/incomplete-draft-/)[1]} />
    <File path={directory + "/incomplete-draft-" + size[0] + ".svg"} as="styles" />
    <AssertMatch actual={styles} expected={/fill="#7fd3e8">Agent</} />
    <AssertMatch actual={styles} expected={/fill="(?!#e6ecf0)#[0-9a-f]{6}">name</} />
  </Each>
</Test>

<Test name="Reach Format and Undo format by keyboard at each size" timeout="90s">
  <TempDir>
    <XMD.Build checkout={checkout}>
      <Each in={[[160,36],[120,30],[72,20]]} let="size">
        <XMD.Repl columns={size[0]} rows={size[1]} waitTimeout="15s">
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="New round draft" focused={true} />
          <Terminal.Type text={nested} />
          <Terminal.WaitForText text="│ <Prompt>Review parcel A17." />
          <Terminal.Key key="Tab" />
          <Terminal.WaitForText text="Discard" focused={true} />
          <Terminal.Key key="ArrowLeft" />
          <Terminal.WaitForText text="Format" focused={true} bold={true} />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Undo format" focused={true} bold={true} />
          <Terminal.WaitForText text={"│     <Prompt>Review parcel A17."} />
          <Terminal.Screenshot name={"format-by-keyboard-" + size[0]} />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Format" focused={true} bold={true} />
          <Terminal.WaitForText text="│ <Prompt>Review parcel A17." />
          <Terminal.Key key="Tab" />
          <Terminal.WaitForText text="Submit" focused={true} bold={true} />
        </XMD.Repl>
      </Each>
    </XMD.Build>
  </TempDir>
</Test>

<Test name="Undo manual formatting restores the caret and scroll position" timeout="90s">
  <Let as="long" value={"<Agent>\n" + Array.from({length:30}, (_, at) => "Line " + (at + 10) + " end.").join("\n") + "\n</Agent>"} />
  <TempDir>
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={72} rows={20} waitTimeout="15s">
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="New round draft" focused={true} />
        <Terminal.Type text={long} />
        <Terminal.WaitForText text="│ </Agent>" />
        <Terminal.Key key="ArrowLeft" />
        <Terminal.Type text="?" />
        <Terminal.WaitForText text="│ </Agent?>" />
        <Terminal.Key key="Backspace" />
        <Terminal.WaitForText text="│ </Agent>" as="last" />
        <Terminal.Scroll at={{row:last.row,column:last.column+4}} delta={-1} />
        <Terminal.WaitForText text="│ </Agent>" present={false} />
        <Terminal.WaitForText text="│ Line 30 end." as="anchor" />
        <Terminal.WaitForText text="Format" as="format" />
        <Terminal.Click at={format} />
        <Terminal.WaitForText text="│   Line 30 end." row={anchor.row} />
        <Terminal.WaitForText text="Undo format" as="undo" />
        <Terminal.Click at={undo} />
        <Terminal.WaitForText text="│ Line 30 end." row={anchor.row} />
        <Terminal.WaitForText text="Undo" present={false} />
        <Terminal.Type text="!" />
        <Terminal.WaitForText text="│ </Agent!>" />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>

<Test name="Format stays reachable beside a running Round at 120×30 and 72×20" timeout="90s">
  <TempDir>
    <XMD.Build checkout={checkout}>
      <Each in={[[120,30],[72,20]]} let="size">
        <XMD.Repl columns={size[0]} rows={size[1]} waitTimeout="15s">
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="New round draft" focused={true} />
          <Terminal.Type text={"```sh exec\nsleep 60\n```"} />
          <Terminal.WaitForText text="Submit" as="submit" />
          <Terminal.Click at={submit} />
          <Terminal.WaitForText text="● Round 1  Shell" />
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="New round draft" focused={true} />
          <Terminal.Type text={nested} />
          <Terminal.WaitForText text="│ </Agent>" />
          <Terminal.WaitForText text="Discard" as="discard" />
          <Terminal.WaitForText text="Format" row={discard.row} as="format" />
          <Terminal.Click at={format} />
          <Terminal.WaitForText text={"│     <Prompt>Review parcel A17."} />
          <Terminal.WaitForText text=" Undo format  " row={discard.row} />
          <Terminal.WaitForText text="Submit" row={discard.row} />
          <Let as="controls" value={discard.row + (size[0] === 72 ? 2 : 4)} />
          <Terminal.WaitForText text="Stop" row={controls} />
          <Terminal.WaitForText text="Pause" row={controls} />
          <Terminal.Screenshot name={"format-beside-running-" + size[0]} />
        </XMD.Repl>
      </Each>
    </XMD.Build>
  </TempDir>
</Test>
