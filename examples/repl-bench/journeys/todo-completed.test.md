<Cwd as="checkout" />
<Let as="todoSidekick" select="code">
  `````xmd
  <WhenPrompt template="{?context}Initialize this Sidekick for an ACP attachment.{?rest}" />
  <Let as="ready" select="code">
  ```xmd
  <Output>Parcel list ready.</Output>
  ```
  </Let>
  {ready}
  <WhenPrompt template={"{?context}The person says:\n\nList the parcel work."} />
  <Let as="list" select="code">
  ````xmd
  <Sidekick.Todo as="items">
  ```diff
  @@ -0,0 +1,13 @@
  +- [x] Read the parcel labels
  +- [x] Weigh the parcels
  +- [ ] Group the Sessions and Transcript rows by Round, with one heading for each Round that ran
  +- [x] Print the return slips
  +- [x] Sort the returns
  +- [ ] Finish the receipt formatting
  +- [x] Check the invoices
  +- [x] Book the courier
  +- [ ] Confirm the pickup window
  +- [x] Pack the glassware
  +- [x] Seal the crates
  +- [ ] Send the dispatch receipt
  +- [x] Count the pallets
  ```
  </Sidekick.Todo>
  ````
  </Let>
  {list}
  <WhenPrompt template="{?receipt}Finish the receipt formatting{?rest}" />
  <Let as="listed" select="code">
  ```xmd
  <Output>Parcel work listed.</Output>
  ```
  </Let>
  {listed}
  <WhenPrompt template="{?before}Review the committed TODO changes{?after}" />
  <Let as="acknowledged" select="code">
  ```xmd
  <Output>TODO change acknowledged.</Output>
  ```
  </Let>
  {acknowledged}
  `````
</Let>

<Test name="Completed TODOs start hidden behind their count and open in place" timeout="90s">
  <TempDir>
    <Cwd as="scratch" />
    <File path="todos.md">{todoSidekick}</File>
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={160} rows={36} scenario={scratch + "/todos.md"} waitTimeout="15s">
        <Repl.Focus.Message />
        <Terminal.Type text="List the parcel work." />
        <Terminal.Key key="Enter" />
        <Terminal.WaitForText text="Parcel work listed." />
        <Terminal.WaitForText text="Todo 4" as="tab" />
        <Terminal.Click at={tab} />
        <Each in={[[160,36],[120,30],[72,20]]} let="size">
          <Terminal.Resize columns={size[0]} rows={size[1]} />
          <Terminal.WaitForText text="☐ Send the dispatch receipt" as="last" />
          <Terminal.WaitForText text="▸ Completed 9" at={{row: last.row + 1, column: last.column}} as="completed" />
          <Terminal.WaitForText text="☐ Finish the receipt formatting" row={last.row - 2} />
          <Terminal.WaitForText text="☑" present={false} />
          <Terminal.WaitForText text="Read the parcel labels" present={false} />
          <Terminal.Screenshot name={"todo-collapsed-" + size.join("x")} />

          <Terminal.Click at={completed} />
          <Terminal.WaitForText text="▾ Completed 9" at={completed} focused={true} />
          <Terminal.WaitForText text="☑ Read the parcel labels" row={completed.row + 1} />
          <If condition={size[0] === 72}>
            {/* The first task is already visible. Wait for the heading to move one notch. */}
            <Terminal.Scroll at={completed} delta={1} />
            <Terminal.WaitForText text="▾ Completed 9" row={completed.row - 3} focused={true} as="scrolled" />
            <Terminal.WaitForText text="☑ Read the parcel labels" row={scrolled.row + 1} />
            <Terminal.WaitForText text="☑ Print the return slips" row={scrolled.row + 3} />
            <Terminal.Scroll at={completed} delta={-1} />
            <Terminal.WaitForText text="▾ Completed 9" at={completed} focused={true} />
          </If>
          <Terminal.WaitForText text="☐ Send the dispatch receipt" at={last} />
          <Terminal.Screenshot name={"todo-opened-" + size.join("x")} />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="▸ Completed 9" at={completed} focused={true} />
          <Terminal.WaitForText text="☑" present={false} />

          <Terminal.Key key="ArrowUp" />
          <Terminal.WaitForText text="☐ Send the dispatch receipt" focused={true} />
          <Terminal.Key key="ArrowDown" />
          <Terminal.WaitForText text="▸ Completed 9" focused={true} />
          <Terminal.Type text=" " />
          <Terminal.WaitForText text="▾ Completed 9" at={completed} focused={true} />
          <Terminal.Type text=" " />
          <Terminal.WaitForText text="▸ Completed 9" at={completed} focused={true} />
        </Each>

        {/* A task completed while they are hidden joins the count, and focus takes the next open one */}
        <Terminal.Key key="ArrowUp" />
        <Terminal.Key key="ArrowUp" />
        <Terminal.WaitForText text="☐ Confirm the pickup window" focused={true} />
        <Terminal.Type text=" " />
        <Terminal.WaitForText text="▸ Completed 10" />
        <Terminal.WaitForText text="Todo 3" />
        <Terminal.WaitForText text="Confirm the pickup window" present={false} />
        <Terminal.WaitForText text="☐ Send the dispatch receipt" focused={true} />
        <Terminal.Screenshot name="todo-completed-one-72x20" />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>
