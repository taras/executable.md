<Test name="Recent History follows Sidekick admissions while historical readings stay in place" timeout="120s">
  <Cwd as="checkout" />
  <XMD.Build checkout={checkout}>
    <TempDir>
      <File path="parcel.md">Parcel 15 verified.</File>
      <Terminal columns={160} rows={36}>
        <XMD.Repl sidekick-agent={checkout + "/examples/repl-bench/fixtures/live-history-parcels.md"} expectExit={true}>
          <Let as="markers" value={Array.from({length: 50}, (_, i) => "Source marker " + (i + 1) + ": inspect parcel.").join("\n")} />
          <Each in={[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]} let="n">
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.Type text={"<Output>Cart review " + n + "</Output>" + (n === 11 ? "\n" + markers : "")} />
            <Terminal.WaitForText text={n === 11 ? "marker 50" : "Cart review " + n} />
            <Terminal.WaitForText text="Discard" as="bar" />
            <Terminal.WaitForText text="Submit" row={bar.row} as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text={n + " Live ✓"} row={35} />
          </Each>

          <Repl.Focus.Message />
          <Terminal.Type text="Prepare for parcel review." />
          <Terminal.WaitForText text="Prepare for parcel review." />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Ready to verify parcels." />

          <Terminal.WaitForText text="11 Live ✓" row={35} as="tip" />
          <Terminal.Click at={tip} />
          <Terminal.WaitForText text="› Round 11" row={1} />
          <Terminal.WaitForText text="Source" row={2} as="source" />
          <Terminal.Click at={source} />
          <Terminal.WaitForText text="Source marker 6:" as="six" />
          <Terminal.Scroll at={six} delta={1} />
          <Terminal.WaitForText text="Source marker 1:" present={false} />
          <Terminal.WaitForText text="Source marker 6:" as="anchor" />
          <Terminal.WaitForText text="Round 11" row={35} as="heading" />

          <Each in={[12, 13, 14, 15]} let="n">
            <XMD.Repl.SidekickPrompt text={"Check parcel " + n + "."} />
            <Terminal.WaitForText text={"11/" + n} />
            <Terminal.WaitForText text={n + " Live ✓"} row={35} as="live" />
            <Let as="numbers" value={Array.from({length: n - 1}, (_, i) => i + 1 + " ✓").join("  ")} />
            <Terminal.WaitForText text={("Round 11   " + numbers).padEnd(live.column - heading.column)} at={heading} />
            <Terminal.WaitForText text="Source marker 6:" row={anchor.row} />
          </Each>

          <Terminal.WaitForText text="15 Live ✓" row={35} as="newest" />
          <Terminal.Click at={newest} />
          <Terminal.WaitForText text="› Round 15" row={1} />
          <Terminal.WaitForText text="Output" row={2} />
          <Terminal.WaitForText text="Parcel 15 verified." at={{row: 4, column: source.column}} />
          <Terminal.WaitForText text="Round 15" row={35} as="heading15" />
          <Terminal.Click at={heading15} />
          <Terminal.WaitForText text="File" row={34} />

          <XMD.Repl.SidekickPrompt text="Check parcel 16." />
          <Terminal.WaitForText text="15/16" />
          <Terminal.WaitForText text="File" row={34} />
          <Terminal.WaitForText text="Round 15" row={35} />

          <Terminal.Click at={heading15} />
          <Terminal.WaitForText text="File" row={34} present={false} />
          <Repl.Focus.History />
          <Terminal.WaitForText text="Round 15" focused={true} row={35} />
          <Terminal.Key key="ArrowRight" />
          <Terminal.WaitForText text="15 ✓" focused={true} row={35} />
          <Each in={[14, 13, 12, 11, 10, 9, 8, 7, 6]} let="order">
            <Terminal.Key key="ArrowLeft" />
            <Terminal.WaitForText text={order + " ✓"} focused={true} row={35} />
          </Each>
          <XMD.Repl.SidekickPrompt text="Check parcel 17." />
          <Terminal.WaitForText text="15/17" />
          <Terminal.WaitForText text="17 Live ✓" row={35} />
          <Terminal.WaitForText text="6 ✓" focused={true} row={35} />
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>
      </Terminal>
    </TempDir>
  </XMD.Build>
</Test>
