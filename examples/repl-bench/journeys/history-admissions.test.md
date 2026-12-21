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
            <Terminal.WaitForText text={n + " ✓"} row={35} />
          </Each>

          <Repl.Focus.Message />
          <Terminal.Type text="Prepare for parcel review." />
          <Terminal.WaitForText text="Prepare for parcel review." />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Ready to verify parcels." />

          <Terminal.WaitForText text="11 ✓" row={35} as="tip" />
          <Terminal.Click at={tip} />
          <Terminal.WaitForText text="11/11" />
          <Terminal.WaitForText text="Source" row={2} as="source" />
          <Terminal.Click at={source} />
          <Terminal.WaitForText text="Source marker 6:" as="six" />
          <Terminal.Scroll at={six} delta={1} />
          <Terminal.WaitForText text="Source marker 1:" present={false} />
          <Terminal.WaitForText text="Source marker 6:" as="anchor" />
          <Terminal.WaitForText text="Round 11" row={35} as="back" />
          <Terminal.Click at={back} />
          <Terminal.WaitForText text="> 11 ✓" row={35} />
          <Terminal.WaitForText text="History" row={35} as="historyButton" />
          <Terminal.WaitForText text="[live]" row={35} present={false} />

          <Each in={[12, 13, 14, 15]} let="n">
            <XMD.Repl.SidekickPrompt text={"Check parcel " + n + "."} />
            <Terminal.WaitForText text={"11/" + n} />
            <Let as="recent" value={Array.from({length: 10}, (_, i) => n - 9 + i)} />
            <Let as="chips" value={recent.map(id => (id === 11 ? "> " : "  ") + id + " ✓").join("")} />
            <Terminal.WaitForText text="[live]" row={35} />
            <Terminal.WaitForText text="[exit]" row={35} as="exitBesideLive" />
            <Terminal.WaitForText text={("History " + chips).padEnd(exitBesideLive.column - historyButton.column)} at={historyButton} />
            <Terminal.WaitForText text="Source marker 6:" row={anchor.row} />
          </Each>

          <Terminal.WaitForText text="15 ✓" row={35} as="newest" />
          <Terminal.Click at={newest} />
          <Terminal.WaitForText text="15/15" />
          <Terminal.WaitForText text="Output" row={2} />
          <Terminal.WaitForText text="Parcel 15 verified." at={{row: 4, column: source.column}} />
          <Terminal.WaitForText text="File" row={35} />

          <XMD.Repl.SidekickPrompt text="Check parcel 16." />
          <Terminal.WaitForText text="15/16" />
          <Terminal.WaitForText text="File" row={35} />
          <Terminal.WaitForText text="Round 15" row={35} as="back15" />

          <Terminal.Click at={back15} />
          <Terminal.WaitForText text="History" row={35} as="history" />
          <Terminal.Click at={history} />
          <Terminal.WaitForText text="1–6" row={35} as="older" />
          <Terminal.Click at={older} />
          <Terminal.WaitForText text="> 6 ✓" row={35} />
          <XMD.Repl.SidekickPrompt text="Check parcel 17." />
          <Terminal.WaitForText text="15/17" />
          <Terminal.WaitForText text="> 6 ✓" row={35} />
          <Terminal.WaitForText text="17 ✓" row={35} present={false} />
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>
      </Terminal>
    </TempDir>
  </XMD.Build>
</Test>
