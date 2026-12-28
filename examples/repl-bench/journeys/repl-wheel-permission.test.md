<Test name="Permission wheel preserves focus and keyboard reaches the final choice" timeout="60s">
  <ReplBench columns={120} rows={30} entryPermissionFixture={true}>
    <Repl.Focus.Draft />
    <ReplBench.Key key="Enter" />
    <ReplBench.Type text={'<AgentProvider name="wheel-permission-fixture" defaultAgent="fixture"><Session name="permission"><Prompt text="many choices" /></Session></AgentProvider>'} />
    <ReplBench.WaitForText text="</AgentProvider>" />
    <ReplBench.Key key="Tab" />
    <ReplBench.Key key="Tab" />
    <ReplBench.WaitForText text="Submit" focused={true} />
    <ReplBench.Key key="Enter" />
    <ReplBench.WaitForText text="Choice 00" />
    <ReplBench.WaitForText text="Choice" focused={true} present={false} />
    <ReplBench.WaitForText text="Permission requested" as="heading" />
    <ReplBench.Key key="ArrowDown" />
    <ReplBench.WaitForText text="Choice 00" focused={true} as="first" />
    <ReplBench.WaitForText text="Permission prose 00" present={false} />
    <ReplBench.Scroll delta={8} at={first} />
    <ReplBench.WaitForText text="Choice 00" focused={true} at={first} />
    <Each in={Array.from({length:99},(_,step)=>step+1)} let="choice">
      <ReplBench.Key key="ArrowDown" />
      <ReplBench.WaitForText text={"Choice "+String(choice).padStart(2,"0")} focused={true} />
    </Each>
    <ReplBench.Resize columns={160} rows={30} />
    <ReplBench.Key key="ArrowLeft" />
    <ReplBench.WaitForText text="Choice 98" focused={true} />
    <ReplBench.Resize columns={124} rows={30} />
    <ReplBench.Key key="ArrowRight" />
    <ReplBench.WaitForText text="Choice 99" focused={true} />
    <Each in={Array.from({length:99},(_,step)=>98-step)} let="choice">
      <ReplBench.Key key="ArrowUp" />
      <ReplBench.WaitForText text={"Choice "+String(choice).padStart(2,"0")} focused={true} />
    </Each>
    <Each in={[1,2,3,4,5,6,7,8]} let="page">
      <ReplBench.Key key="PageUp" />
    </Each>
    <ReplBench.WaitForText text="Choice" focused={true} present={false} />
    <ReplBench.WaitForText text="Tab regions" present={false} />
    <ReplBench.WaitForText text="Permission prose 01" as="prose" />
    <ReplBench.WaitForText text="Permission prose 00" at={{row:prose.row-1,column:prose.column}} />
    <ReplBench.Scroll delta={1} at={prose} />
    <ReplBench.WaitForText text="Permission prose 04" at={prose} />
    <ReplBench.WaitForText text="Permission prose 03" at={{row:prose.row-1,column:prose.column}} />
    <ReplBench.Scroll delta={1} at={prose} />
    <ReplBench.WaitForText text="Permission prose 07" at={prose} />
    <ReplBench.Scroll delta={-1} at={prose} />
    <ReplBench.WaitForText text="Permission prose 04" at={prose} />
    <ReplBench.Scroll delta={-1} at={prose} />
    <ReplBench.WaitForText text="Permission prose 01" at={prose} />
    <ReplBench.WaitForText text="Permission prose 00" at={{row:prose.row-1,column:prose.column}} />
    <ReplBench.WaitForText text="Choice" focused={true} present={false} />
    <ReplBench.WaitForText text="Enter decides" present={false} />
    <ReplBench.Scroll delta={80} at={prose} />
    <ReplBench.WaitForText text="Choice 99" />
    <ReplBench.WaitForText text="Close" row={heading.row} />
    <ReplBench.Scroll delta={-80} at={prose} />
    <ReplBench.WaitForText text="Permission prose 00" at={{row:prose.row-1,column:prose.column}} />
    <Each in={[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16]} let="page">
      <ReplBench.Key key="PageDown" />
    </Each>
    <ReplBench.WaitForText text="Choice 99" as="last" />
    <ReplBench.WaitForText text="Close" row={heading.row} />
    <ReplBench.WaitForText text="completed." present={false} />
    <Each in={[1,2,3,4,5,6,7,8]} let="page">
      <ReplBench.Key key="PageUp" />
    </Each>
    <ReplBench.WaitForText text="Permission prose 01" at={prose} />
    <ReplBench.WaitForText text="Permission prose 00" at={{row:prose.row-1,column:prose.column}} />
    <ReplBench.WaitForText text="Choice 00" present={false} />
    <ReplBench.WaitForText text="Choice 99" present={false} />
    <ReplBench.WaitForText text="[↑ earlier]" present={false} />
    <ReplBench.WaitForText text="[↓ later]" present={false} />
    <ReplBench.WaitForText text="[Scroll up]" present={false} />
    <ReplBench.WaitForText text="[Scroll down]" present={false} />
    <Each in={[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16]} let="page">
      <ReplBench.Key key="PageDown" />
    </Each>
    <ReplBench.WaitForText text="Choice 99" at={last} />
    <ReplBench.Click at={last} />
    <ReplBench.WaitForText text="1 ✓" />
    <ReplBench.WaitForText text="XMD REPL    ←  →" row={0} endOfLine={true} />
    {/* Output's first row under its heading, below the Round's Source */}
    <ReplBench.WaitForText text="Output ──" as="output" />
    <ReplBench.WaitForText text="Permission prompt completed." row={output.row+1} />
    <ReplBench.WaitForText text="Round 1" row={2} />
    <ReplBench.WaitForText text="Expected one prompt and exactly one decision selecting Choice 99." present={false} />
  </ReplBench>
</Test>
