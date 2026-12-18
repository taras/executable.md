<Test name="A delegated headline reaches the requesting Round and the next question waits" timeout="90s">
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
          <Terminal.Key key="Tab" />
          <Terminal.Key key="Tab" />
          <Terminal.WaitForText text=">Submit" />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Round 1 › Elicit" />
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
          <Terminal.WaitForText text="Let Sidekick decide once" as="decide" />
          <Terminal.Click at={decide} />
          <Terminal.WaitForText text="Round 1 resumed." />
          <Terminal.WaitForText text=" Submit " present={false} />
          <Terminal.WaitForText text=" Close " present={false} />
          <Terminal.Screenshot name="delegated-receipt" />
          <Terminal.WaitForText text="[answer]" as="again" />
          <Terminal.Click at={again} />
          <Terminal.WaitForText text="What should the checkout confirmation say?" />
          <Terminal.WaitForText text="Ask Sidekick" />
          <Terminal.WaitForText text="Let Sidekick decide once" present={false} />
          <Terminal.Screenshot name="next-question" />
          <ReplBench.SidekickProvider.Requests method="session/prompt" as="requests" />
          <AssertEquals actual={requests.map(r => r.payload)} expected={[
            "Suggest an answer for this field.\nReturn only the wording in Output.\nWhich empty-cart message should I use?\nField: headline",
            "Choose the answer for this field once.\nReturn only the wording in Output.\nWhich empty-cart message should I use?\nField: headline"
          ]} />
          <File path="headline.json" as="received" />
          <AssertEquals actual={JSON.parse(received)} expected={{headline:"Your cart is empty. Add an item to get started."}} />
        </XMD.Repl>
      </ReplBench.SidekickProvider.Record>
    </XMD.Build>
  </TempDir>
</Test>

<Test name="Answer in History returns to the same Round and unfinished headline" timeout="60s">
  <Cwd as="checkout" />
  <TempDir>
    <XMD.Build checkout={checkout}>
      <ReplBench.SidekickProvider.Record>
        <XMD.Repl columns={160} rows={36} scenario={checkout + "/examples/repl-bench/fixtures/round-question-help.md"}>
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text="<Output>Previous checkout.</Output>" />
          <Terminal.Key key="Tab" />
          <Terminal.Key key="Tab" />
          <Terminal.WaitForText text=">Submit" />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="1 ✓" />
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={'<Elicit schema={{type:"object",properties:{headline:{type:"string",minLength:1}},required:["headline"],additionalProperties:false}} as="chosen">Which empty-cart message should I use?</Elicit>\n\n<Output>{chosen.headline}</Output>'} />
          <Terminal.Key key="Tab" />
          <Terminal.Key key="Tab" />
          <Terminal.WaitForText text=">Submit" />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="[answer]" as="pending" />
          <Terminal.Click at={pending} />
          <Terminal.WaitForText text="Round 2 › Elicit" />
          <Terminal.Type text="Your basket" />
          <Terminal.WaitForText text="= Your basket" />
          <Repl.Focus.History />
          <Terminal.Key key="ArrowRight" />
          <Terminal.WaitForText text="> 1" />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="Round 1 · ✓ completed" />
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
