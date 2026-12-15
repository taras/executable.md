# Follow a running Round

The gates keep each caller running while the terminal shows the returned child. Each case reads the breadcrumb and document from a single frame of the Round pane.

<Cwd as="checkout" />
<Let as="directory" value="examples/repl-bench/fixtures/round-expansion" />
<File path={directory + "/order.md"} as="order" />
<File path={directory + "/entry.md"} as="report" />

## Two mugs for Saturday pickup

<Let as="stages" value={[
  {"gate": "root", "marker": "Saturday market order", "path": "", "lines": ["Mara packed two blue mugs for the morning pickup.", "<Checkout />", "The customer will bring the blue order slip.", "<PickupWindow />", "Keep this note with the parcel."]},
  {"gate": "checkout", "marker": "Checkout receipt M-42", "path": "Checkout", "lines": ["Two blue mugs at $10.00 each.", "<Totals />", "Charge the customer the order total."], "title": "Entering Checkout shows its own local body"},
  {"gate": "totals", "marker": "Order totals", "path": "Checkout › Totals", "lines": ["Merchandise subtotal: $20.00", "<CalculateTax />", "Add the sales tax to the merchandise subtotal."], "title": "Entering Totals shows its own local body"},
  {"gate": "calculate-tax", "marker": "Sales tax calculation", "path": "Checkout › Totals › CalculateTax", "lines": ["Taxable amount: $20.00", "Tax rate: 8%"], "title": "Entering CalculateTax shows its own local body"},
  {"gate": "tax", "marker": "Sales tax: $1.60", "path": "Checkout › Totals", "lines": [], "title": "Tax returns into the live Totals document", "prior": 2, "slot": "<CalculateTax />"},
  {"gate": "total", "marker": "Order total: $21.60", "path": "Checkout", "lines": [], "title": "Totals returns its own order total to Checkout", "prior": 1, "slot": "<Totals />"},
  {"gate": "receipt", "marker": "Receipt M-42 · Paid $21.60 for two mugs.", "path": "", "lines": [], "title": "The Checkout receipt returns before pickup starts", "prior": 0, "slot": "<Checkout />"},
  {"gate": "pickup", "marker": "Saturday pickup schedule", "path": "PickupWindow", "lines": ["The morning counter opens at 10 am.", "Reserve a one-hour pickup window."], "title": "The later pickup call has its own live body"},
  {"gate": "confirmation", "marker": "Pickup confirmed for Saturday, 10–11 am.", "path": "", "lines": [], "title": "Pickup returns to the still-running document", "prior": 6, "slot": "<PickupWindow />"},
  {"gate": "completed", "marker": "Pickup confirmed for Saturday, 10–11 am.", "path": "", "lines": ["Saturday market order", "Mara packed two blue mugs for the morning pickup.", "Payment", "Receipt M-42 · Paid $21.60 for two mugs.", "The customer will bring the blue order slip.", "Pickup", "Pickup confirmed for Saturday, 10–11 am.", "Keep this note with the parcel."], "title": "The entire expanded document completes"}
]} />

<Let as="pin" value={{...stages[1], gate:"calculate-tax", title:"An explicitly selected earlier scope stays selected", pin:true}} />
<Let as="catalog" value={{...stages[0], gate:"calculate-tax", title:"Choosing the catalog root holds the Round until live following resumes", pin:true, catalog:true}} />
<Each in={[...stages.slice(1),pin,catalog]} let="stage">
  <Test name={stage.title} timeout="60s">
    <TempDir>
      <XMD.Build checkout={checkout}>
        <XMD.Repl columns={240} rows={64} include={[checkout + "/" + directory]}>
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={order} />
          <Terminal.WaitForText text="Submit" as="submit" />
          <Terminal.Click at={submit} />
          <Terminal.WaitForText text="● running · user" />

          <Each in={stages.slice(0, stages.findIndex(item => item.gate === stage.gate))} let="earlier">
            <Let as="gate" value={"at-" + earlier.gate} />
            <File path="waiting-for">{gate}</File>

            ```sh exec silent
            gate=$(cat waiting-for)
            while [ ! -f "$gate" ]; do sleep 0.05; done
            ```

            <If condition={stage.slot !== undefined && stages[stage.prior].gate === earlier.gate}>
              <Repl.Panes.Round text={earlier.marker} as="caller" />
              <AssertStringIncludes actual={caller.body} expected={stage.slot} />
              <File path="caller.json"><Json value={caller} /></File>
            </If>
            <If condition={stage.pin === true && earlier.gate === "totals"}>
              <Repl.Panes.Round text="Merchandise subtotal: $20.00" as="totals" />
              <AssertStringIncludes actual={totals.heading} expected="Checkout › Totals" />
              <If condition={stage.catalog === true}>
                <Terminal.WaitForText text="› Totals" as="entries" />
                <Terminal.Click at={entries} />
                <Terminal.WaitForText text="entry-1" as="root" />
                <Terminal.Click at={root} />
                <Terminal.WaitForText text="1. [unfinished] entry-1" present={false} />
                <Terminal.WaitForText text="[live]" />
              </If>
              <If condition={stage.catalog !== true}>
                <Terminal.WaitForText text="› Checkout" as="ancestor" />
                <Terminal.Click at={ancestor} />
              </If>
              <Repl.Panes.Round text={stage.marker} as="pinned" />
              <File path="pinned.json"><Json value={pinned} /></File>
            </If>
            <File path={"release-" + earlier.gate}>advance</File>
          </Each>
          <If condition={stage.gate === "completed"}>
            <Terminal.WaitForText text="1 ✓" />
          </If>
          <If condition={stage.gate !== "completed"}>
            <Let as="gate" value={"at-" + stage.gate} />
            <File path="waiting-for">{gate}</File>

            ```sh exec silent
            gate=$(cat waiting-for)
            while [ ! -f "$gate" ]; do sleep 0.05; done
            ```
          </If>
          <Repl.Panes.Round text={stage.marker} as="frame" />
          <Terminal.Screenshot name={stage.pin ? "pinned-checkout" : stage.gate} />
          <If condition={stage.pin === true}>
            <File path="pinned.json" as="pinned" />
            <AssertEquals actual={frame.heading} expected={JSON.parse(pinned).heading} />
            <AssertEquals actual={frame.body} expected={JSON.parse(pinned).body} />
          </If>
          <Let as="trail" value={frame.heading.replace(/^(.*?Round 1) · running/, "$1").replace(/\s+(?:● ACTIVE|✓ COMPLETED).*$/, "").replace(/\s*›\s*/g, " › ")} />
          <AssertEquals actual={trail.replace(/^\s*(?:>|Entries)?\s*›\s*/, "").trim()} expected={stage.gate === "completed" ? "Entry 1" : "Round 1" + (stage.path ? " › " + stage.path : "")} />
          <AssertStringIncludes actual={stage.gate === "completed" ? frame.heading : frame.bar} expected={stage.gate === "completed" ? "COMPLETED" : "● running"} />
          <Let as="headings" value={["Saturday market order", "Checkout receipt M-42", "Order totals", "Sales tax calculation", "Saturday pickup schedule"]} />
          <Let as="local" value={stage.gate === "tax" ? headings[2] : stage.gate === "total" ? headings[1] : ["receipt", "confirmation", "completed"].includes(stage.gate) ? headings[0] : stage.marker} />
          <AssertEquals actual={headings.filter(text => frame.body.includes(text))} expected={[local]} msg="Only the current document is visible" />
          <Each in={stage.lines} let="line">
            <AssertStringIncludes actual={frame.body} expected={line} />
          </Each>
          <If condition={stage.slot !== undefined}>
            <File path="caller.json" as="saved" />
            <AssertEquals actual={frame.body} expected={JSON.parse(saved).body.replace(stage.slot,stage.marker)} msg="Only the child’s call site changes in the held caller" />
          </If>
          <If condition={stage.pin === true}>
            <Terminal.WaitForText text="[live]" as="resume" />
            <Terminal.Click at={resume} />
            <Repl.Panes.Round text="Sales tax calculation" as="resumed" />
            <AssertStringIncludes actual={resumed.heading} expected="Totals › CalculateTax" />
          </If>
          <If condition={stage.gate === "completed"}>
            <Let as="outputRows" value={frame.body.split("\n").map(line => line.replace(/^\s*│?\s*/, "").trimEnd())} />
            <Let as="sourceRow" value={outputRows.indexOf("Source")} />
            <Let as="output" value={outputRows.slice(outputRows.indexOf("Output") + 1, sourceRow < 0 ? undefined : sourceRow).filter(Boolean)} />
            <AssertEquals actual={output} expected={stage.lines} />
          </If>
        </XMD.Repl>
      </XMD.Build>
    </TempDir>
  </Test>
</Each>

## Empty-cart review

<Let as="question" value="Read cart.md. Why does an empty cart produce NaN?" />
<Let as="first" value="Reading cart.md." />
<Let as="second" value="The subtotal has no starting value. An empty cart produces NaN." />
<Let as="answer" value="Final review: initialize subtotal to zero." />
<Let as="turns" value={[
  "The first reply delta is readable inside Prompt",
  "Public activity stays separate from the partial answer",
  "The second delta extends the same live reply",
  "Session receives the actual Prompt return once"
]} />

<Each in={turns} let="title">
  <Test name={title} timeout="60s">
    <TempDir>
      <XMD.Build checkout={checkout}>
        <XMD.Repl columns={240} rows={64} plugins={[checkout + "/" + directory + "/provider.ts"]}>
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={report} />
          <Terminal.WaitForText text="Submit" as="submit" />
          <Terminal.Click at={submit} />

          ```sh exec silent
          while [ ! -f at-session ]; do sleep 0.05; done
          ```

          <If condition={title === turns[3]}>
            <Repl.Panes.Round text="Investigate the empty-cart total." as="session" />
            <AssertStringIncludes actual={session.body} expected="End of the coder’s report." />
            <File path="session.json"><Json value={session} /></File>
          </If>
          <File path="release-session">enter Prompt</File>

          ```sh exec silent
          while [ ! -f waiting-1 ]; do sleep 0.05; done
          ```

          <File path="release-1">first delta</File>

          ```sh exec silent
          while [ ! -f waiting-2 ]; do sleep 0.05; done
          ```

          <If condition={title === turns[0] || title === turns[1]}>
            <Repl.Panes.Round text={first} as="prefix" />
            <AssertStringIncludes actual={prefix.heading} expected="Session › Prompt" />
            <AssertStringIncludes actual={prefix.body} expected={question} />
            <AssertEquals actual={prefix.body.indexOf(question) < prefix.body.indexOf(first)} expected={true} />
            <File path="prefix.json"><Json value={prefix} /></File>
            <Terminal.Screenshot name="first-delta" />
          </If>
          <File path="release-2">Working</File>

          ```sh exec silent
          while [ ! -f waiting-3 ]; do sleep 0.05; done
          ```

          <If condition={title === turns[1]}>
            <Terminal.WaitForText text="Working" />
            <Repl.Panes.Round text={first} as="activity" />
            <File path="prefix.json" as="saved" />
            <AssertStringIncludes actual={activity.heading} expected="Working" />
            <AssertEquals actual={activity.body} expected={JSON.parse(saved).body} />
            <Terminal.Screenshot name="working" />
          </If>
          <File path="release-3">second delta</File>

          ```sh exec silent
          while [ ! -f waiting-4 ]; do sleep 0.05; done
          ```

          <If condition={title === turns[2] || title === turns[3]}>
            <Repl.Panes.Round text={second} as="reply" />
            <AssertStringIncludes actual={reply.heading} expected="Session › Prompt" />
            <Let as="lines" value={reply.body.split("\n").map(line => line.replace(/^\s*│?\s*/, "").trimEnd())} />
            <AssertEquals actual={lines[lines.indexOf(first) + 1]?.replace(/▍$/, "")} expected={second} />
            <Terminal.Screenshot name="second-delta" />
          </If>
          <File path="release-4">settle</File>

          ```sh exec silent
          while [ ! -f returned ]; do sleep 0.05; done
          ```

          <If condition={title === turns[3]}>
            <Repl.Panes.Round text={answer} as="returned" />
            <File path="session.json" as="saved" />
            <Let as="before" value={JSON.parse(saved)} />
            <Let as="slot" value={'<Prompt text="' + question + '" />'} />
            <AssertEquals actual={returned.heading} expected={before.heading} />
            <AssertStringIncludes actual={returned.heading} expected="Session" />
            <AssertStringIncludes actual={before.body} expected={slot} />
            <AssertEquals actual={returned.body} expected={before.body.replace(slot,answer)} />
            <AssertStringIncludes actual={returned.bar} expected="● running" />
            <Terminal.Screenshot name="session-after-return" />
          </If>
          <File path="finish">finish</File>
          <Terminal.WaitForText text="1 ✓" />
          <File path="requests.json" as="requests" />
          <AssertEquals actual={JSON.parse(requests)} expected={[question]} />
        </XMD.Repl>
      </XMD.Build>
    </TempDir>
  </Test>
</Each>

## Two identical calls

<Test name="Each occurrence of the same invocation replaces only its own call site" timeout="60s">
  <Let as="repeated" select="code">
    ~~~~xmd
    # The handoff log

    ```sh exec silent
    printf ready > admitted
    while [ ! -f first ]; do sleep 0.05; done
    ```

    <File path="note.txt" />

    Between readings.

    ```sh exec silent
    printf ready > between
    while [ ! -f second ]; do sleep 0.05; done
    ```

    <File path="note.txt" />

    End of the log.

    ```sh exec silent
    printf ready > after
    while [ ! -f finish ]; do sleep 0.05; done
    ```
    ~~~~
  </Let>
  <TempDir>
    <Cwd as="components" />
    <File path="Reading.md">{repeated}</File>
    <File path="note.txt">Packed at the counter.</File>
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={240} rows={64} include={[components]}>
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={"<Reading />"} />
        <Terminal.WaitForText text="Submit" as="submit" />
        <Terminal.Click at={submit} />

        ```sh exec silent
        while [ ! -f admitted ]; do sleep 0.05; done
        ```

        <Terminal.WaitForText text="› Reading" />
        <Let as="slot" value={'<File path="note.txt" />'} />
        <Terminal.WaitForText text={slot} />
        <Repl.Panes.Round text="End of the log." as="original" />
        <AssertEquals actual={original.body.split(slot).length} expected={3} />
        <File path="first">go</File>
        <Terminal.WaitForText text="Packed at the counter." />
        <Repl.Panes.Round text="End of the log." as="one" />
        <AssertEquals actual={one.body} expected={original.body.replace(slot,"Packed at the counter.")} />
        <File path="note.txt">Handed to Mara.</File>
        <File path="second">go</File>
        <Terminal.WaitForText text="Handed to Mara." />
        <Repl.Panes.Round text="End of the log." as="both" />
        <AssertEquals actual={both.body} expected={one.body.replace(slot,"Handed to Mara.")} />
        <AssertEquals actual={both.heading} expected={original.heading} />
        <AssertStringIncludes actual={both.bar} expected="● running" />
        <File path="finish">finish</File>
        <Terminal.WaitForText text="1 ✓" />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>
