<Each in={["suggested", "delegated"]} let="choice">
  <Test name={"The requesting Round receives the " + choice + " headline and asks again"} timeout="90s">
    <Cwd as="checkout" />
    <TempDir>
      <Let as="source" select="code">
        ```xmd
        <Elicit schema={{type:"object",properties:{headline:{type:"string",minLength:1}},required:["headline"],additionalProperties:false}} as="headline">Which empty-cart message should I use?</Elicit>

        <File path="headline.json"><Json value={headline} /></File>

        <Elicit schema={{type:"object",properties:{confirmation:{type:"string",minLength:1}},required:["confirmation"],additionalProperties:false}} as="confirmation">What should the checkout confirmation say?</Elicit>
        ```
      </Let>
      <XMD.Build checkout={checkout}>
        <ReplBench.SidekickProvider.Record>
          <XMD.Repl columns={160} rows={36} scenario={checkout + "/examples/repl-bench/fixtures/round-question-help.md"}>
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.Type text={source} />
            <Terminal.WaitForText text="Discard  Submit" as="buttons" />
            <Terminal.WaitForText text="Submit" row={buttons.row} as="submit" />
            <Terminal.Click at={submit} />
            <Terminal.WaitForText text="› Elicit" />
            <Terminal.WaitForText text="Answer" as="answer" />
            <Terminal.Click at={answer} />
            <Terminal.WaitForText text=" Submit " />
            <Terminal.WaitForText text=" Close " />
            <Terminal.WaitForText text="[submit]" present={false} />
            <Terminal.WaitForText text="[close]" present={false} />
            <Terminal.WaitForText text="Esc closes" present={false} />
            <Terminal.WaitForText text="PgUp/PgDn scrolls" present={false} />
            <Terminal.Type text="Your basket" />
            <Terminal.WaitForText text="= Your basket" />
            <Terminal.Screenshot name="manual-question" />
            <Terminal.WaitForText text="Ask Sidekick" as="ask" />
            <Terminal.Click at={ask} />
            <Terminal.WaitForText text="[S] suggests: Your cart is empty." />
            <Terminal.WaitForText text="= Your basket" />
            <Terminal.Screenshot name="manual-suggestion" />
            <Terminal.WaitForText text={choice === "delegated" ? "Let Sidekick decide once" : "Use this answer"} as="decide" />
            <Terminal.Click at={decide} />
            <Terminal.WaitForText text="Round 1 resumed." />
            <Terminal.WaitForText text=" Submit " present={false} />
            <Terminal.WaitForText text=" Close " present={false} />
            <Terminal.WaitForText text={choice === "delegated" ? "Sidekick chose:" : "You chose:"} />
            <Terminal.Screenshot name={choice + "-receipt"} />
            <Terminal.WaitForText text="[answer]" as="again" />
            <Terminal.Click at={again} />
            <Terminal.WaitForText text="What should the checkout confirmation say?" />
            <Terminal.WaitForText text="Ask Sidekick" />
            <Terminal.WaitForText text="Let Sidekick decide once" present={false} />
            <Terminal.Screenshot name="next-question" />
            <ReplBench.SidekickProvider.Requests method="session/prompt" as="requests" />
            <AssertEquals actual={requests.map(r => r.payload)} expected={(choice === "delegated" ? [
              "Suggest an answer for this field.\nReturn only the wording in Output.\nWhich empty-cart message should I use?\nField: headline",
              "Choose the answer for this field once.\nReturn only the wording in Output.\nWhich empty-cart message should I use?\nField: headline"
            ] : ["Suggest an answer for this field.\nReturn only the wording in Output.\nWhich empty-cart message should I use?\nField: headline"])} />
            <File path="headline.json" as="received" />
            <AssertEquals actual={JSON.parse(received)} expected={{headline:choice === "delegated" ? "Your cart is empty. Add an item to get started." : "Your cart is empty."}} />
          </XMD.Repl>
        </ReplBench.SidekickProvider.Record>
      </XMD.Build>
    </TempDir>
  </Test>
</Each>

<Test name="Answer in History returns to the same Round and unfinished headline" timeout="60s">
  <Cwd as="checkout" />
  <TempDir>
    <XMD.Build checkout={checkout}>
      <ReplBench.SidekickProvider.Record>
        <XMD.Repl columns={160} rows={36} scenario={checkout + "/examples/repl-bench/fixtures/round-question-help.md"}>
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text="<Output>Previous checkout.</Output>" />
          <Terminal.WaitForText text="Discard  Submit" as="buttons" />
          <Terminal.WaitForText text="Submit" row={buttons.row} as="submit" />
          <Terminal.Click at={submit} />
          <Terminal.WaitForText text="1 ✓" />
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={'<Elicit schema={{type:"object",properties:{headline:{type:"string",minLength:1}},required:["headline"],additionalProperties:false}} as="chosen">Which empty-cart message should I use?</Elicit>\n\n<Output>{chosen.headline}</Output>'} />
          <Terminal.WaitForText text="Discard  Submit" as="buttons" />
          <Terminal.WaitForText text="Submit" row={buttons.row} as="submit" />
          <Terminal.Click at={submit} />
          <Terminal.WaitForText text="[answer]" as="pending" />
          <Terminal.Click at={pending} />
          <Terminal.WaitForText text="Round 2 › Elicit" />
          <Terminal.Type text="Your basket" />
          <Terminal.WaitForText text="= Your basket" />
          <Terminal.WaitForText text="History" row={35} as="history" />
          <Terminal.Click at={history} />
          <Terminal.Region name="history">
            <Terminal.WaitForText text="out" as="older" />
            <Terminal.Click at={older} />
          </Terminal.Region>
          <Terminal.WaitForText text="reading earlier" />
          <Terminal.WaitForText text="Answer Round 2" as="answer" />
          <Terminal.Click at={answer} />
          <Terminal.WaitForText text="Round 2 › Elicit" />
          <Terminal.WaitForText text="= Your basket" />
          <Terminal.Screenshot name="history-return" />
          <Terminal.Type text=" is ready to fill." />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="2 ✓" />
          <ReplBench.SidekickProvider.Requests method="session/prompt" as="requests" />
          <AssertEquals actual={requests} expected={[]} />
          <XMD.Repl.EntryOutput entry={2} as="result" />
          <AssertEquals actual={result.text} expected="Your basket is ready to fill." />
        </XMD.Repl>
      </ReplBench.SidekickProvider.Record>
    </XMD.Build>
  </TempDir>
</Test>

<Test name="A queued suggestion reaches the manual Round after earlier Sidekick messages" timeout="90s">
  <Cwd as="checkout" />
  <TempDir>
    <XMD.Build checkout={checkout}>
      <ReplBench.SidekickProvider.Record>
        <XMD.Repl columns={160} rows={36} sidekick-agent="bench-session-peer">
          <Terminal.Type text="Review the invoice." />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="[S] working" />
          <Loop max={200}>
            <ReplBench.SidekickProvider.Requests method="session/prompt" as="active" />
            <If condition={active.length > 0}><Break /></If>
            <Sleep duration="50ms" />
          </Loop>
          <Terminal.Type text="Check the subtotal." />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="[U] Check the subtotal." />
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={'<Elicit schema={{type:"object",properties:{headline:{type:"string",minLength:1}},required:["headline"],additionalProperties:false}} as="chosen">Which empty-cart message should I use?</Elicit>\n\n<File path="chosen.json"><Json value={chosen} /></File>'} />
          <Terminal.WaitForText text="Discard  Submit" as="buttons" />
          <Terminal.WaitForText text="Submit" row={buttons.row} as="submit" />
          <Terminal.Click at={submit} />
          <Terminal.WaitForText text="[answer]" as="answer" />
          <Terminal.Click at={answer} />
          <Terminal.WaitForText text="Ask Sidekick" as="ask" />
          <Terminal.Click at={ask} />
          <Terminal.WaitForText text="Waiting for Sidekick…" />
          <ReplBench.SidekickProvider.Requests method="session/prompt" as="held" />
          <AssertEquals actual={held.map(m => m.payload)} expected={["Review the invoice."]} />
          <File path="invoice-outcome.md">complete</File>
          <Terminal.WaitForText text="[S] suggests: Your cart is empty." />
          <Terminal.WaitForText text="Use this answer" as="use" />
          <Terminal.Click at={use} />
          <Terminal.WaitForText text="You chose:" />
          <Terminal.WaitForText text="1 ✓" row={35} />
          <File path="chosen.json" as="received" />
          <AssertEquals actual={JSON.parse(received)} expected={{headline:"Your cart is empty."}} />
          <ReplBench.SidekickProvider.Requests method="session/prompt" as="calls" />
          <AssertEquals actual={calls.map(m => m.payload)} expected={["Review the invoice.", "Check the subtotal.", "Suggest an answer for this field.\nReturn only the wording in Output.\nWhich empty-cart message should I use?\nField: headline"]} />
        </XMD.Repl>
      </ReplBench.SidekickProvider.Record>
    </XMD.Build>
  </TempDir>
</Test>
