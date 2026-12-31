<Test name="Round 235 keeps its uncertain receipt while Round 250 runs" timeout="300s">
  <Cwd as="checkout" />
  <File path="examples/repl-bench/fixtures/reopen-sidekick.cjs" as="peer" />
  <TempDir>
    <File path="agent.cjs">{peer}</File>
    <Let as="agent" value="node ./agent.cjs older-feedback" />
    <XMD.Build checkout={checkout}>
      <Terminal columns={160} rows={36}>
        <XMD.Repl expectExit={true} as="seed">
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>

        ```sh exec
        cd "{checkout}/examples/repl-bench/fixtures"
        deno run --allow-all --node-modules-dir=manual --cached-only --frozen --config "{checkout}/deno.json" "{checkout}/examples/repl-bench/fixtures/seed-history.ts" "{seed.resume.home}" "{seed.location}" 234
        ```

        <XMD.Repl resume={seed.resume} sidekick-agent={agent} waitTimeout="15s" expectExit={true} as="closed">
          <Repl.Focus.Message />
          <Terminal.Type text="Save the label colour." />
          <Terminal.Key key="Enter" />
          <Repl.Sidekick.OpenAnswer />
          <Terminal.WaitForText text="○ amber" focused={true} />
          <Terminal.Type text=" " />
          <Terminal.WaitForText text="◉ amber" focused={true} />
          <Terminal.WaitForText text="Submit to Sidekick" as="submitAnswer" />
          <Terminal.Click at={submitAnswer} />
          <Terminal.WaitForText text="The saved label is amber." />
          <Repl.Focus.Message />
          <Terminal.Type text="Inspect the earlier run." />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="[R] Round 235 · × failed" />
          <Terminal.WaitForText text="Automatic feedback · generating" />
          <Terminal.WaitForText text="Stop Sidekick" as="stop" />
          <Terminal.Click at={stop} />
          <Terminal.WaitForText text="Feedback receipt unknown." />
          <Terminal.WaitForText text="Sidekick · working" present={false} />
          <Terminal.WaitForText text="[R] Round 235 · × failed" as="failed" />
          <Terminal.WaitForText text="↳ Started by Sidekick" at={{row:failed.row+1,column:failed.column+4}} />
          <Terminal.WaitForText text="Feedback receipt unknown." at={{row:failed.row+2,column:failed.column+4}} />
          <Terminal.WaitForText text="Answer saved. Feedback" present={false} />
          <Terminal.Screenshot name="earlier-round-235" />
          <Each in={Array.from({length:14}, (_, i) => i+236)} let="n">
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.Type text={"<Output>Parcel " + n + "</Output>"} />
            <Terminal.WaitForText text={"Parcel " + n} />
            <Terminal.WaitForText text="Discard" as="bar" />
            <Terminal.WaitForText text="Submit" row={bar.row} as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text={n + " ✓"} row={35} />
          </Each>
          <Repl.Focus.Message />
          <Terminal.Type text="Inspect the next run separately." />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Held · Sidekick stopped" />
          <Terminal.WaitForText text="Start Sidekick" as="start" />
          <Terminal.Click at={start} />
          <Terminal.WaitForText text="Sidekick · waiting for Round 250" />
          <Terminal.WaitForText text="[R] Round 250 · ● running" as="running" />
          <Terminal.WaitForText text="[R] Round 235 · × failed" as="prior" />
          <Terminal.WaitForText text="↳ Started by Sidekick" at={{row:prior.row+1,column:prior.column+4}} />
          <Terminal.WaitForText text="Feedback receipt unknown." at={{row:prior.row+2,column:prior.column+4}} />
          <Terminal.WaitForText text="Feedback receipt unknown." count={1} />
          <AssertEquals actual={prior.row < running.row} expected={true} />
          <Terminal.Screenshot name="earlier-round-while-running-wide" />
          <Terminal.Resize columns={72} rows={20} />
          <Repl.Focus.Message />
          <Terminal.WaitForText text="[R] Round 250 · ● running" as="tail" />
          <Terminal.Screenshot name="later-round-narrow" />
          <Terminal.Scroll at={tail} delta={-2} />
          <Terminal.WaitForText text="[R] Round 235 · × failed" as="older" />
          <Terminal.WaitForText text="↳ Started by Sidekick" at={{row:older.row+1,column:older.column+4}} />
          <Terminal.WaitForText text="Feedback receipt unknown." at={{row:older.row+2,column:older.column+4}} />
          <Terminal.Screenshot name="earlier-round-narrow" />
          <Terminal.Key key="Ctrl+C" />
        </XMD.Repl>
        ```sh exec
        cd "{checkout}/examples/repl-bench/fixtures"
        deno run --allow-all --node-modules-dir=manual --cached-only --frozen --config "{checkout}/deno.json" "{checkout}/examples/repl-bench/fixtures/redeliver-feedback.ts" "{closed.resume.home}" "{closed.location}" entry-235
        ```

        <Terminal.Resize columns={160} rows={36} />
        <XMD.Repl resume={closed.resume} sidekick-agent={agent}>
          <Repl.Focus.Message />
          <Terminal.WaitForText text="Feedback receipt unknown." count={1} />
          <Terminal.WaitForText text="[R] Round 235 · × failed" as="retained" />
          <Terminal.WaitForText text="↳ Started by Sidekick" at={{row:retained.row+1,column:retained.column+4}} />
          <Terminal.WaitForText text="Feedback receipt unknown." at={{row:retained.row+2,column:retained.column+4}} />
          <Terminal.Screenshot name="redelivered-receipt-reopened" />
        </XMD.Repl>
      </Terminal>
    </XMD.Build>
  </TempDir>
</Test>
