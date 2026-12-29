# Follow a running Round

Follow the two-mug order through the production REPL. The fixture waits at each call and return so you can read the breadcrumb, body and running status from the same Round pane frame.

Each journey clicks Submit only after the draft shows the last line it typed. An empty draft draws Submit as an inactive label, and the REPL resolves a click against the frame its coordinates came from.

<Cwd as="checkout" />
<Let as="directory" value="examples/repl-bench/fixtures/round-expansion" />
<File path={directory + "/order.md"} as="order" />
<File path={directory + "/entry.md"} as="report" />

<Let as="documentTitles" value={["Saturday market order", "Checkout receipt M-42", "Order totals", "Sales tax calculation", "Saturday pickup schedule"]} />

## Two mugs for Saturday pickup

<Test name="Checkout and pickup return to their places in the Saturday order" timeout="60s">
  <TempDir>
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={240} rows={140} include={[checkout + "/" + directory]}>
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={order} />
        <Terminal.WaitForText text="Keep this note with the parcel." />
        <Terminal.WaitForText text="Submit" as="submit" />
        <Terminal.Click at={submit} />
        <Terminal.WaitForText text="● Round 1  " />
        <Terminal.WaitForText text="Round 1" row={2} />

        ```sh exec silent
        while [ ! -f at-root ]; do sleep 0.05; done
        ```

        <Repl.Panes.Round text="Saturday market order" as="root" />
        <AssertMatch actual={root.heading} expected={/Round 1(?: · running)?$/} />
        <AssertMatch actual={root.bar} expected={/^● Round 1 {2}\S/} />
        <AssertMatch actual={root.actions} expected={/\+ New Round\s+Pause\s+Stop$/} />
        <AssertEquals actual={documentTitles.filter(title => root.body.includes(title))} expected={["Saturday market order"]} />
        <AssertStringIncludes actual={root.body} expected="Mara packed two blue mugs for the morning pickup." />
        <AssertStringIncludes actual={root.body} expected="<Checkout />" />
        <AssertStringIncludes actual={root.body} expected="The customer will bring the blue order slip." />
        <AssertStringIncludes actual={root.body} expected="<PickupWindow />" />
        <AssertStringIncludes actual={root.body} expected="Keep this note with the parcel." />
        <Terminal.Screenshot name="root" />

        <File path="release-root">enter Checkout</File>

        ```sh exec silent
        while [ ! -f at-checkout ]; do sleep 0.05; done
        ```

        <Repl.Panes.Round text="Checkout receipt M-42" as="checkoutReceipt" />
        <AssertMatch actual={checkoutReceipt.heading} expected={/Round 1(?: · running)?\s*›\s*Checkout$/} />
        <AssertMatch actual={checkoutReceipt.bar} expected={/^● Round 1 {2}\S/} />
        <AssertEquals actual={documentTitles.filter(title => checkoutReceipt.body.includes(title))} expected={documentTitles.slice(0, 2)} />
        <AssertStringIncludes actual={checkoutReceipt.body} expected="Two blue mugs at $10.00 each." />
        <AssertStringIncludes actual={checkoutReceipt.body} expected="<Totals />" />
        <AssertStringIncludes actual={checkoutReceipt.body} expected="Charge the customer the order total." />
        <Terminal.Screenshot name="checkout" />

        <File path="release-checkout">enter Totals</File>

        ```sh exec silent
        while [ ! -f at-totals ]; do sleep 0.05; done
        ```

        <Repl.Panes.Round text="Order totals" as="totals" />
        <AssertMatch actual={totals.heading} expected={/Round 1(?: · running)?\s*›\s*Checkout\s*›\s*Totals$/} />
        <AssertMatch actual={totals.bar} expected={/^● Round 1 {2}\S/} />
        <AssertEquals actual={documentTitles.filter(title => totals.body.includes(title))} expected={documentTitles.slice(0, 3)} />
        <AssertStringIncludes actual={totals.body} expected="Merchandise subtotal: $20.00" />
        <AssertStringIncludes actual={totals.body} expected="<CalculateTax />" />
        <AssertStringIncludes actual={totals.body} expected="Add the sales tax to the merchandise subtotal." />
        <Terminal.Screenshot name="totals" />

        <File path="release-totals">enter CalculateTax</File>

        ```sh exec silent
        while [ ! -f at-calculate-tax ]; do sleep 0.05; done
        ```

        <Repl.Panes.Round text="Sales tax calculation" as="calculation" />
        <AssertMatch actual={calculation.heading} expected={/Round 1(?: · running)?\s*›\s*Checkout\s*›\s*Totals\s*›\s*CalculateTax$/} />
        <AssertMatch actual={calculation.bar} expected={/^● Round 1 {2}\S/} />
        <AssertEquals actual={documentTitles.filter(title => calculation.body.includes(title))} expected={documentTitles.slice(0, 4)} />
        <AssertStringIncludes actual={calculation.body} expected="Taxable amount: $20.00" />
        <AssertStringIncludes actual={calculation.body} expected="Tax rate: 8%" />
        <Terminal.Screenshot name="calculate-tax" />

        <File path="release-calculate-tax">return sales tax to Totals</File>

        ```sh exec silent
        while [ ! -f at-tax ]; do sleep 0.05; done
        ```

        <Repl.Panes.Round text="<CalculateTax />" as="afterTax" />
        <AssertMatch actual={afterTax.heading} expected={/Round 1(?: · running)?\s*›\s*Checkout\s*›\s*Totals$/} />
        <AssertMatch actual={afterTax.bar} expected={/^● Round 1 {2}\S/} />
        <AssertEquals actual={afterTax.source.replaceAll("▶","│")} expected={totals.source.replaceAll("▶","│")} />
        <Terminal.Screenshot name="tax" />

        <File path="release-tax">return the order total to Checkout</File>

        ```sh exec silent
        while [ ! -f at-total ]; do sleep 0.05; done
        ```

        <Repl.Panes.Round text="<Totals />" as="afterTotals" />
        <AssertMatch actual={afterTotals.heading} expected={/Round 1(?: · running)?\s*›\s*Checkout$/} />
        <AssertMatch actual={afterTotals.bar} expected={/^● Round 1 {2}\S/} />
        <AssertEquals actual={afterTotals.source.replaceAll("▶","│")} expected={checkoutReceipt.source.replaceAll("▶","│")} />
        <Terminal.Screenshot name="total" />

        <File path="release-total">return the receipt to the order</File>

        ```sh exec silent
        while [ ! -f at-receipt ]; do sleep 0.05; done
        ```

        <Repl.Panes.Round text="<Checkout />" as="afterCheckout" />
        <AssertMatch actual={afterCheckout.heading} expected={/Round 1(?: · running)?$/} />
        <AssertMatch actual={afterCheckout.bar} expected={/^● Round 1 {2}\S/} />
        <AssertEquals actual={afterCheckout.source.replaceAll("▶","│")} expected={root.source.replaceAll("▶","│")} />
        <Terminal.Screenshot name="receipt" />

        <File path="release-receipt">enter PickupWindow</File>

        ```sh exec silent
        while [ ! -f at-pickup ]; do sleep 0.05; done
        ```

        <Repl.Panes.Round text="Saturday pickup schedule" as="pickup" />
        <AssertMatch actual={pickup.heading} expected={/Round 1(?: · running)?\s*›\s*PickupWindow$/} />
        <AssertMatch actual={pickup.bar} expected={/^● Round 1 {2}\S/} />
        <AssertEquals actual={documentTitles.filter(title => pickup.body.includes(title))} expected={[documentTitles[0], documentTitles[4]]} />
        <AssertStringIncludes actual={pickup.body} expected="The morning counter opens at 10 am." />
        <AssertStringIncludes actual={pickup.body} expected="Reserve a one-hour pickup window." />
        <Terminal.Screenshot name="pickup" />

        <File path="release-pickup">return the pickup confirmation</File>

        ```sh exec silent
        while [ ! -f at-confirmation ]; do sleep 0.05; done
        ```

        <Repl.Panes.Round text="<PickupWindow />" as="afterPickup" />
        <AssertMatch actual={afterPickup.heading} expected={/Round 1(?: · running)?$/} />
        <AssertMatch actual={afterPickup.bar} expected={/^● Round 1 {2}\S/} />
        <AssertEquals actual={afterPickup.source.replaceAll("▶","│")} expected={root.source.replaceAll("▶","│")} />
        <Terminal.Screenshot name="confirmation" />

        <File path="release-confirmation">complete the order</File>

        <Terminal.WaitForText text="1 ✓" />
        <Repl.Panes.Round text="Pickup confirmed for Saturday, 10–11 am." as="completed" />
        <AssertEquals actual={documentTitles.filter(title => completed.source.includes(title))} expected={["Saturday market order"]} />
        <AssertMatch actual={completed.heading} expected={/^Round 1$/} />
        <Let as="rows" value={completed.output.split("\n").map(line => line.replace(/^\s*│?\s*/, "").trimEnd())} />
        <Terminal.WaitForText text="Output ─" />
        <Let as="output" value={rows.filter(line => line && !/^─+$/.test(line))} />
        <AssertEquals actual={output} expected={[
          "Saturday market order",
          "Mara packed two blue mugs for the morning pickup.",
          "Payment",
          "Receipt M-42 · Paid $21.60 for two mugs.",
          "The customer will bring the blue order slip.",
          "Pickup",
          "Pickup confirmed for Saturday, 10–11 am.",
          "Keep this note with the parcel."
        ]} />
        <Terminal.Screenshot name="completed" />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>

## Select Checkout in the breadcrumb

<Test name="The selected Checkout breadcrumb stays pinned until live following resumes" timeout="60s">
  <TempDir>
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={240} rows={64} include={[checkout + "/" + directory]}>
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={order} />
        <Terminal.WaitForText text="Keep this note with the parcel." />
        <Terminal.WaitForText text="Submit" as="submit" />
        <Terminal.Click at={submit} />
        <Terminal.WaitForText text="● Round 1  " />

        <File path="release-root">enter Checkout</File>
        <File path="release-checkout">enter Totals</File>
        <Repl.Panes.Round text="Merchandise subtotal: $20.00" as="totals" />
        <AssertMatch actual={totals.heading} expected={/Round 1(?: · running)?\s*›\s*Checkout\s*›\s*Totals$/} />

        <Terminal.WaitForText text="› Checkout" as="ancestor" />
        <Terminal.Click at={ancestor} />
        <Repl.Panes.Round text="Markdown definition" as="selected" />
        <AssertEquals actual={documentTitles.filter(title => selected.body.includes(title))} expected={["Checkout receipt M-42"]} />
        <AssertMatch actual={selected.heading} expected={/Round 1(?: · running)?\s*›\s*Checkout\s+.*● running/} />
        <AssertStringIncludes actual={selected.body} expected="Two blue mugs at $10.00 each." />
        <AssertStringIncludes actual={selected.body} expected="<Totals />" />
        <AssertStringIncludes actual={selected.body} expected="Charge the customer the order total." />

        <File path="release-totals">enter CalculateTax</File>
        ```sh exec silent
        while [ ! -f at-calculate-tax ]; do sleep 0.05; done
        ```

        <Repl.Panes.Round text="Checkout receipt M-42" as="pinned" />
        <AssertEquals actual={pinned.heading} expected={selected.heading} />
        <AssertEquals actual={pinned.body} expected={selected.body} />
        <AssertMatch actual={pinned.bar} expected={/^● Round 1 {2}\S/} />
        <Terminal.Screenshot name="pinned-checkout" />

        <Terminal.Click at={pinned.control} />
        <Repl.Panes.Round text="Sales tax calculation" as="resumed" />
        <AssertMatch actual={resumed.heading} expected={/Round 1(?: · running)?\s*›\s*Checkout\s*›\s*Totals\s*›\s*CalculateTax$/} />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>

## Choose the order root from the Round heading

<Test name="The heading's root stays pinned until live following resumes" timeout="60s">
  <TempDir>
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={240} rows={64} include={[checkout + "/" + directory]}>
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={order} />
        <Terminal.WaitForText text="Keep this note with the parcel." />
        <Terminal.WaitForText text="Submit" as="submit" />
        <Terminal.Click at={submit} />
        <Terminal.WaitForText text="● Round 1  " />

        <File path="release-root">enter Checkout</File>
        <File path="release-checkout">enter Totals</File>
        <Repl.Panes.Round text="Merchandise subtotal: $20.00" as="totals" />
        <AssertMatch actual={totals.heading} expected={/Round 1(?: · running)?\s*›\s*Checkout\s*›\s*Totals$/} />

        <Terminal.WaitForText text="› Totals" as="entries" />
        <Terminal.Click at={entries} />
        <Repl.Panes.Round text="Markdown definition" as="totalsSource" />
        <Terminal.WaitForText text="Round 1" row={2} as="root" />
        <Terminal.Click at={root} />
        <Repl.Panes.Round text="Saturday market order" as="selected" />
        <AssertEquals actual={documentTitles.filter(title => selected.body.includes(title))} expected={["Saturday market order"]} />
        <AssertMatch actual={selected.heading} expected={/Round 1(?: · running)?\s+.*● running/} />
        <AssertStringIncludes actual={selected.body} expected="Mara packed two blue mugs for the morning pickup." />
        <AssertStringIncludes actual={selected.body} expected="<Checkout />" />
        <AssertStringIncludes actual={selected.body} expected="The customer will bring the blue order slip." />
        <AssertStringIncludes actual={selected.body} expected="<PickupWindow />" />
        <AssertStringIncludes actual={selected.body} expected="Keep this note with the parcel." />

        <File path="release-totals">enter CalculateTax</File>
        ```sh exec silent
        while [ ! -f at-calculate-tax ]; do sleep 0.05; done
        ```

        <Repl.Panes.Round text="Saturday market order" as="pinned" />
        <AssertEquals actual={pinned.heading} expected={selected.heading} />
        <AssertEquals actual={pinned.body} expected={selected.body} />
        <AssertMatch actual={pinned.bar} expected={/^● Round 1 {2}\S/} />
        <Terminal.Screenshot name="pinned-root" />

        <Terminal.Click at={pinned.control} />
        <Repl.Panes.Round text="Sales tax calculation" as="resumed" />
        <AssertMatch actual={resumed.heading} expected={/Round 1(?: · running)?\s*›\s*Checkout\s*›\s*Totals\s*›\s*CalculateTax$/} />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>

## Empty-cart review

The provider pauses between reply deltas, public activity and its final answer. Hold the Session open after Prompt returns to read the answer in its original place.

<Let as="question" value="Read cart.md. Why does an empty cart produce NaN?" />
<Let as="first" value="Reading cart.md." />
<Let as="second" value="The subtotal has no starting value. An empty cart produces NaN." />
<Let as="answer" value="Final review: initialize subtotal to zero." />

<Test name="Prompt streams a reply and returns its final answer to the running Session" timeout="60s">
  <TempDir>
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={240} rows={64} plugins={[checkout + "/" + directory + "/provider.ts"]}>
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={report} />
        <Terminal.WaitForText text="File the finding with the checkout review." />
        <Terminal.WaitForText text="Submit" as="submit" />
        <Terminal.Click at={submit} />
        <Terminal.WaitForText text="● Round 1  " />

        ```sh exec silent
        while [ ! -f at-session ]; do sleep 0.05; done
        ```

        <Repl.Panes.Round text="Investigate the empty-cart total." as="session" />
        <AssertStringIncludes actual={session.body} expected="End of the coder’s report." />
        <Let as="slot" value={'<Prompt text="' + question + '" />'} />
        <AssertStringIncludes actual={session.body} expected={slot} />
        <File path="release-session">enter Prompt</File>

        ```sh exec silent
        while [ ! -f waiting-1 ]; do sleep 0.05; done
        ```

        <File path="release-1">first delta</File>

        ```sh exec silent
        while [ ! -f waiting-2 ]; do sleep 0.05; done
        ```

        <Terminal.WaitForText text={first} />
        <Repl.Panes.Round text={slot} as="prefix" />
        <AssertStringIncludes actual={prefix.heading} expected="Session › Prompt" />
        <AssertStringIncludes actual={prefix.body} expected={question} />
        <AssertEquals actual={prefix.source.includes(first)} expected={false} />
        <AssertMatch actual={prefix.bar} expected={/^● Round 1 {2}\S/} />
        <Terminal.Screenshot name="first-delta" />
        <File path="release-2">Working</File>

        ```sh exec silent
        while [ ! -f waiting-3 ]; do sleep 0.05; done
        ```

        <Terminal.WaitForText text="Working" />
        <Terminal.WaitForText text={first} />
        <Repl.Panes.Round text={slot} as="activity" />
        <AssertEquals actual={activity.bar} expected="● Round 1  Working" />
        <AssertEquals actual={activity.heading.includes("Working")} expected={false} />
        <AssertEquals actual={activity.body} expected={prefix.body} />
        <Terminal.Screenshot name="working" />
        <File path="release-3">second delta</File>

        ```sh exec silent
        while [ ! -f waiting-4 ]; do sleep 0.05; done
        ```

        <Terminal.WaitForText text={first} />
        <Terminal.WaitForText text="↳ Working" />
        <Terminal.WaitForText text={second} present={false} />
        <Repl.Panes.Round text={slot} as="reply" />
        <AssertStringIncludes actual={reply.heading} expected="Session › Prompt" />
        <AssertEquals actual={reply.source.includes(second)} expected={false} />
        <Terminal.Screenshot name="second-delta" />
        <File path="release-4">settle</File>

        ```sh exec silent
        while [ ! -f returned ]; do sleep 0.05; done
        ```

        <Repl.Panes.Round text={slot} as="returned" />
        <AssertEquals actual={returned.heading} expected={session.heading} />
        <AssertStringIncludes actual={returned.heading} expected="Session" />
        <AssertStringIncludes actual={returned.source} expected={slot} />
        <AssertMatch actual={returned.bar} expected={/^● Round 1 {2}\S/} />
        <Terminal.Screenshot name="session-after-return" />
        <File path="finish">finish</File>
        <Terminal.WaitForText text="1 ✓" />
        <Repl.Panes.Round text={answer} as="settled" />
        <AssertStringIncludes actual={settled.output} expected={answer} />
        <File path="requests.json" as="requests" />
        <AssertEquals actual={JSON.parse(requests)} expected={[question]} />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>

## Two identical calls

<Test name="Repeated invocations preserve their Source slots and record each result in Output" timeout="60s">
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
        <Terminal.WaitForText text="<Reading />" />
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

        ```sh exec silent
        while [ ! -f between ]; do sleep 0.05; done
        ```
        <Repl.Panes.Round text="End of the log." as="one" />
        <AssertEquals actual={one.source.split(slot).length} expected={3} />
        <File path="note.txt">Handed to Mara.</File>
        <File path="second">go</File>

        ```sh exec silent
        while [ ! -f after ]; do sleep 0.05; done
        ```
        <Repl.Panes.Round text="End of the log." as="both" />
        <AssertEquals actual={both.source.split(slot).length} expected={3} />
        <AssertEquals actual={both.heading} expected={original.heading} />
        <AssertMatch actual={both.bar} expected={/^● Round 1 {2}\S/} />
        <File path="finish">finish</File>
        <Terminal.WaitForText text="1 ✓" />
        <Repl.Panes.Round text="Handed to Mara." as="finished" />
        <AssertEquals actual={finished.output.indexOf("Packed at the counter.") >= 0 && finished.output.indexOf("Packed at the counter.") < finished.output.indexOf("Handed to Mara.")} expected={true} />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>

## Two parcels packed at once

The two parcels are packed side by side. The lower one finishes first, so its result is ready before the upper one. Output keeps both where the order wrote them: each command's lines at its own place, the lower parcel's result below the upper parcel's command, and the upper parcel's result above the lower one once it arrives.

<Test name="Parallel parcels keep document order in live Output when they finish in reverse" timeout="60s">
  <Let as="parcels" select="code">
    ~~~~xmd
    Before the parcels.

    <All>
    <Spawn>

    ```sh exec
    printf 'upper-wrote\n'
    printf ready > upper-started
    while [ ! -f upper-go ]; do sleep 0.05; done
    ```

    Upper parcel packed.
    </Spawn>
    <Spawn>

    ```sh exec
    printf 'lower-wrote\n'
    printf ready > lower-started
    while [ ! -f lower-go ]; do sleep 0.05; done
    ```

    Lower parcel **packed**.
    </Spawn>
    </All>

    After the parcels.
    ~~~~
  </Let>
  <TempDir>
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={240} rows={140}>
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={parcels} />
        <Terminal.WaitForText text="After the parcels." />
        <Terminal.WaitForText text="Submit" as="submit" />
        <Terminal.Click at={submit} />

        ```sh exec silent
        while [ ! -f upper-started ] || [ ! -f lower-started ]; do sleep 0.05; done
        ```

        <Terminal.WaitForText text="lower-wrote" />
        <Terminal.WaitForText text="2 steps" />
        <File path="lower-go">go</File>
        <Terminal.WaitForText text="Lower parcel packed." />

        <Terminal.Screenshot name="parcels-reversed" />
        <Repl.Panes.Round text="Lower parcel packed." as="reversed" />
        <Let as="live" value={reversed.output.split("\n").map(line => line.replace(/^\s*│?\s*/, "").trimEnd())} />
        <Let as="at" value={text => live.findIndex(line => line.includes(text))} />
        <AssertEquals actual={[at("Before the parcels."), at("upper-wrote"), at("lower-wrote"), at("Lower parcel packed.")].every((one, index, all) => one >= 0 && (index === 0 || one > all[index - 1])) ? true : live} expected={true} />
        <AssertEquals actual={live.filter(line => line === "Command stdout").length} expected={2} />
        <AssertEquals actual={at("Upper parcel packed.")} expected={-1} />
        <AssertEquals actual={at("After the parcels.")} expected={-1} />
        <AssertEquals actual={live.filter(line => /^[\u2800-\u28ff] Shell {2}running +\d+s$/.test(line)).length} expected={1} />
        <AssertEquals actual={at("Shell  running") > at("upper-wrote") && at("Shell  running") < at("lower-wrote") ? true : live} expected={true} />

        <File path="upper-go">go</File>
        <Terminal.WaitForText text="1 ✓" />
        <Repl.Panes.Round text="After the parcels." as="settled" />
        <Let as="final" value={settled.output.split("\n").map(line => line.replace(/^\s*│?\s*/, "").trimEnd())} />
        <Let as="on" value={text => final.findIndex(line => line.includes(text))} />
        <AssertEquals actual={[on("Before the parcels."), on("upper-wrote"), on("Upper parcel packed."), on("lower-wrote"), on("Lower parcel packed."), on("After the parcels.")].every((one, index, all) => one >= 0 && (index === 0 || one > all[index - 1])) ? true : final} expected={true} />
        <AssertEquals actual={final.some(line => line.includes("running"))} expected={false} />
        <Terminal.Screenshot name="parcels-settled" />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>

## A parcel at its authored column

The invoice calls A, whose entire definition is B. The packing list calls B
inside a pair of C tags. C’s Markdown definition projects that content with `<Content />`. Both documents use the same B and hold it until the
test releases its return.

<Let as="parcel" value={directory + "/parcel"} />
<Let as="demoCalls" value={["DemoCheckout", "DemoInvoice", "DemoTotals", "DemoSalesTax", "DemoTaxRate"]} />
<Let as="receiptLines" value={["Checkout receipt", "Invoice A17", "Subtotal: $20.00", "Taxable amount: $20.00", "Local tax rate: 8%", "Sales tax: $1.60", "Total: $21.60", "Invoice complete.", "Receipt ready."]} />

<File path={directory + "/DemoCheckout.md"} as="srcDemoCheckout" />
<File path={directory + "/DemoInvoice.md"} as="srcDemoInvoice" />
<File path={directory + "/DemoTotals.md"} as="srcDemoTotals" />
<File path={directory + "/DemoSalesTax.md"} as="srcDemoSalesTax" />
<File path={directory + "/DemoTaxRate.md"} as="srcDemoTaxRate" />
<Let as="demoSources" value={{DemoCheckout: srcDemoCheckout, DemoInvoice: srcDemoInvoice, DemoTotals: srcDemoTotals, DemoSalesTax: srcDemoSalesTax, DemoTaxRate: srcDemoTaxRate}} />

<File path={parcel + "/invoice.md"} as="invoiceEntry" />
<File path={parcel + "/packing.md"} as="packingEntry" />

<TempDir>
  <Each in={["invoice", "packing"]} let="fixture">
    <Let as="entry" value={fixture === "invoice" ? invoiceEntry : packingEntry} />
    <Each in={[[160, 36], [72, 20]]} let="size">
      <Test name={fixture + " keeps the parcel at its authored column at " + size.join("×")} timeout="60s">
        <Dir path={fixture + "-" + size[0]}>
          <XMD.Build checkout={checkout}>
            <XMD.Repl columns={size[0]} rows={size[1]} include={[checkout + "/" + parcel]} plugins={[checkout + "/" + parcel + "/checkpoints.ts"]}>
              <Let as="invoice" value={fixture === "invoice"} />
              <Let as="first" value={invoice ? "Invoice begins." : "Packing list begins."} />
              <Let as="last" value={invoice ? "Invoice ends." : "Packing list ends."} />
              <Let as="slot" value={invoice ? "<A />" : "<B />"} />
              <Repl.Focus.Draft />
              <Terminal.Key key="Enter" />
              <Terminal.Type text={entry.trimEnd()} />
              <Terminal.WaitForText text={last} />
              <Terminal.WaitForText text="Submit" as="submit" />
              <Terminal.Click at={submit} />
              <Terminal.WaitForText text="Submit" present={false} />

              <Repl.Panes.Round text={slot} as="original" />
              <Let as="column" value={original.body.split("\n").find(line => line.includes(slot)).indexOf(slot)} />
              <Let as="margin" value={original.body.split("\n").find(line => line.includes(first)).indexOf(first)} />
              <AssertEquals actual={column} expected={margin + (invoice ? 0 : 2)} />

              <File path="enter-parent">enter the call</File>

              ```sh exec silent
              while [ ! -f at-b ]; do sleep 0.05; done
              ```

              <Repl.Panes.Round text={"<B />"} brackets={0x7fd3e8} as="held" />
              <AssertMatch actual={held.bar} expected={/^● Round 1 {2}\S/} />
              <AssertMatch actual={held.actions} expected={/^(?:>\s*)?\+ New Round\s+Pause\s+Stop$/} />
              <AssertEquals actual={/ACTIVE|● running/.test(held.heading + held.body)} expected={false} />
              <Terminal.Screenshot name={fixture + "-held-" + size.join("x")} />

              <File path="release-b">return the parcel count</File>
              <Repl.Panes.Round text={"<B />"} brackets={0x5aa87c} as="returned" />
              <File path="frames.json"><Json value={{column, margin, first, last, held, returned}} /></File>
              <Terminal.Screenshot name={fixture + "-returned-" + size.join("x")} />
              <File path="return-parent">finish the Round</File>
              <Terminal.WaitForText text="1 ✓" />
              <Terminal.WaitForText text="Stop" present={false} />
              <Repl.Panes.Round text="Parcel counted." as="settled" />
              <File path="settled.json"><Json value={settled} /></File>
              <AssertEquals actual={settled.bar} expected="" />
              <AssertMatch actual={settled.actions} expected={/^(?:>\s*)?\+ New Round$/} />
            </XMD.Repl>
          </XMD.Build>
        </Dir>
      </Test>
    </Each>
  </Each>

  ## Indentation inside a substituted definition

  The note starts two cells inside the packing list. Its own B call starts two cells further in.

  <Each in={[[72,20], [160,36]]} let="size">
    <Test name={"A multiline parcel note retains both authored indents at " + size.join("×")} timeout="60s">
      <TempDir>
        <XMD.Build checkout={checkout}>
          <XMD.Repl columns={size[0]} rows={size[1]} include={[checkout + "/" + parcel]}>
            <Repl.Focus.Draft />
            <Terminal.Key key="Enter" />
            <Terminal.Type text={"Packing begins.\n  <ParcelNote />\nPacking ends."} />
            <Terminal.WaitForText text="Packing ends." />
            <Terminal.WaitForText text="Submit" as="submit" />
            <Terminal.Click at={submit} />
            <Repl.Panes.Round text={"<B />"} brackets={0x7fd3e8} as="note" />
            <Let as="lines" value={note.body.split("\n")} />
            <Let as="margin" value={lines.find(line => line.includes("Packing begins.")).indexOf("Packing begins.")} />
            <Let as="slot" value={lines.findIndex(line => line.includes("Parcel note."))} />
            <AssertEquals actual={lines.slice(slot,slot+3).map(line => line.slice(margin).trimEnd())} expected={["  Parcel note.", "    <B />", "  End note."]} />
            <File path="release-b">return the parcel count</File>
            <Terminal.WaitForText text="1 ✓" />
          </XMD.Repl>
        </XMD.Build>
      </TempDir>
    </Test>
  </Each>

  ## Follow the checkout receipt

  Five recorded definitions make up this checkout. TaxRate acknowledges its admission before starting the ten-second timer. During that hold you can open each definition, change the viewport, and return to the same live instruction.

  <Test name="TaxRate keeps the five callers in order, then folds into the SalesTax return" timeout="150s">
    <Dir path="checkout">
      <XMD.Build checkout={checkout}>
        <XMD.Repl columns={240} rows={64} include={[checkout + "/" + directory]} plugins={[checkout + "/" + directory + "/tax-rate.ts"]}>
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={"<DemoCheckout />"} />
          <Terminal.WaitForText text="<DemoCheckout />" />
          <Terminal.WaitForText text="Submit" as="submit" />
          <Terminal.Click at={submit} />

          ```sh exec silent
          while [ ! -f at-tax-rate ]; do sleep 0.05; done
          ```

          <Repl.Panes.Round text="Local tax rate: 8%" as="entered" />
          <AssertStringIncludes actual={entered.source} expected="Checkout receipt" />
          <AssertMatch actual={entered.source} expected={/^ {2}▶ {2}\x60{3}sh exec silent$/m} />
          <AssertStringIncludes actual={entered.source} expected="Total: $21.60" />
          <AssertMatch actual={entered.output} expected={/^\s*Checkout receipt\n[\s\S]*Taxable amount: \$20\.00\n[\s\S]*^\s*\S+ Shell {2}running +\d+s$/m} />

          <Each in={demoCalls} let="call">
            <If condition={call === "DemoTaxRate"}>
              <Repl.Focus.SelectedWork />
              <Terminal.Key key="Enter" />
            </If>
            <If condition={call === "DemoSalesTax"}>
              <Repl.Focus.SelectedWork />
              <Terminal.Key key="ArrowLeft" />
              <Terminal.Key key="Enter" />
            </If>
            <If condition={call !== "DemoTaxRate" && call !== "DemoSalesTax"}>
              <Terminal.WaitForText text={"› " + call} row={2} as="breadcrumb" />
              <Terminal.Click at={breadcrumb} />
            </If>
            <Repl.Panes.Round text="Markdown definition" as="source" />
            <File path={call + ".json"}><Json value={source} /></File>
            <AssertStringIncludes actual={source.heading} expected="● running" />
            <AssertEquals actual={source.controlForeground} expected={0x7fd3e8} />
            <If condition={call === "DemoSalesTax"}>
              <Terminal.Hover at={source.control} />
              <Terminal.WaitForText text="Follow running component" />
              <Terminal.Hover at={{row: 0, column: 0}} />
              <Terminal.WaitForText text="Follow running component" present={false} />
            </If>
            <Terminal.Key key="ArrowRight" />
            <Terminal.WaitForText text="Follow running component" as="tip" />
            <File path="tooltip.json"><Json value={{tip, control: source.control}} /></File>
            <If condition={call === "DemoSalesTax"}><Terminal.Screenshot name="follow-SalesTax" /></If>
            <Terminal.Key key="Enter" />
            <Terminal.WaitForText text="Markdown definition" present={false} />
            <Repl.Panes.Round text="Local tax rate: 8%" as="live" />
            <AssertEquals actual={live.source} expected={entered.source} />
          </Each>

          <Terminal.Resize columns={72} rows={20} />
          <Terminal.WaitForText text="Rounds" as="roundTab" />
          <Terminal.Click at={roundTab} />
          <Terminal.WaitForText text="› DemoSalesTax" row={3} as="inner" />
          <Terminal.Click at={inner} />
          <Repl.Panes.Round text="Markdown definition" as="salesDefinition" />
          <Terminal.WaitForText text="› DemoCheckout" row={2} as="outer" />
          <Terminal.Click at={outer} />
          <Repl.Panes.Round text="# Checkout receipt" as="checkoutDefinition" />
          <AssertStringIncludes actual={checkoutDefinition.body} expected="<DemoInvoice />" />
          <Terminal.Click at={checkoutDefinition.control} />
          <Terminal.Resize columns={240} rows={64} />
          <Repl.Panes.Round text="Local tax rate: 8%" as="leafAgain" />
          <File path="hold-exit">pause before the call folds</File>
          <File path="release-tax-rate">start the ten-second timer</File>
          <Repl.Panes.Round text={'<Sleep duration="10s" />'} brackets={0x7fd3e8} as="deepest" />
          <Terminal.Screenshot name="active-path" />
          <Repl.Focus.SelectedWork />
          <Terminal.Key key="Enter" />
          <Repl.Panes.Round text="Invocation" as="timer" />
          <Terminal.Key key="ArrowRight" />
          <Terminal.WaitForText text="● running" focused={true} />
          <Terminal.Key key="Enter" />
          <Terminal.WaitForText text="› Sleep" focused={true} />
          <Repl.Panes.Round text={'<Sleep duration="10s" />'} brackets={0x7fd3e8} as="resumedTimer" />
          <AssertEquals actual={resumedTimer.control} expected={undefined} />
          <Terminal.WaitForText text="› Sleep" row={3} as="leafCrumb" />
          <AssertEquals actual={[resumedTimer.focus.row, resumedTimer.focus.column]} expected={[leafCrumb.row, leafCrumb.column]} />
          <Repl.Focus.SelectedWork />
          <Terminal.Resize columns={160} rows={36} />
          <Repl.Panes.Round text="<Sleep" brackets={0x7fd3e8} as="wide" />
          <Terminal.Screenshot name="taxrate-160x36" />
          <Terminal.WaitForText text="› DemoSalesTax" row={3} as="wideSales" />
          <Terminal.Click at={wideSales} />
          <Repl.Panes.Round text="Markdown definition" as="widePinned" />
          <Terminal.Hover at={widePinned.control} />
          <Terminal.WaitForText text="Follow running component" />
          <Terminal.Screenshot name="follow-160x36" />
          <Terminal.Click at={widePinned.control} />
          <Repl.Panes.Round text="<Sleep" brackets={0x7fd3e8} as="wideResumed" />
          <Terminal.Hover at={{row: 0, column: 0}} />
          <Terminal.WaitForText text="Follow running component" present={false} />
          <Terminal.Resize columns={72} rows={20} />
          <Terminal.WaitForText text="Rounds" as="rounds" />
          <Terminal.Click at={rounds} />
          <Repl.Panes.Round text="<Sleep" brackets={0x7fd3e8} as="narrow" />
          <Each in={[wide, wideResumed, narrow]} let="frame">
            <AssertStringIncludes actual={frame.heading} expected={demoCalls.join(" › ")} />
            <AssertEquals actual={frame.heading.includes("● running")} expected={false} />
            <AssertEquals actual={frame.control} expected={undefined} />
            <AssertMatch actual={frame.bar} expected={/^● Round 1 {2}\S/} />
            <AssertEquals actual={frame.body.includes("<Demo")} expected={false} />
            <AssertEquals actual={/ACTIVE|WAITING|EXIT/.test(frame.body)} expected={false} />
            <AssertEquals actual={frame.body.split("▶").length} expected={2} />
            <AssertMatch actual={frame.body} expected={/▶ {2}<Sleep duration="10s" \/>$/m} />
            <AssertEquals actual={frame.brackets.filter(one => one.foreground === 0x7fd3e8).map(one => one.line.includes('<Sleep duration="10s" />'))} expected={[true]} />
          </Each>
          <Let as="deepestLines" value={deepest.source.split("\n")} />
          <Let as="pendingSleeps" value={deepest.brackets.filter(one => one.line.includes('<Sleep duration="6s" />') && one.foreground === 0x4e8b9c)} />
          <AssertEquals actual={deepestLines.find(line => line.includes('<Sleep duration="10s" />')).indexOf('<Sleep duration="10s" />')} expected={deepestLines.find(line => line.includes("Taxable amount: $20.00")).indexOf("Taxable amount: $20.00")} />
          <AssertEquals actual={pendingSleeps.length} expected={4} />
          <AssertEquals actual={deepestLines.filter(line => line.includes('<Sleep duration="6s" />')).every(line => !/● ACTIVE|● WAITING|◀ EXIT|✓ SETTLED/.test(line))} expected={true} />
          <Let as="wideLines" value={wide.source.split("\n")} />
          <AssertEquals actual={wideLines.find(line => line.includes('<Sleep duration="10s" />')).indexOf('<Sleep duration="10s" />')} expected={wideLines.find(line => line.includes("Taxable amount: $20.00")).indexOf("Taxable amount: $20.00")} />
          <Terminal.Screenshot name="taxrate-72x20" />
          <Terminal.WaitForText text="› DemoSalesTax" row={3} as="narrowSales" />
          <Terminal.Click at={narrowSales} />
          <Repl.Panes.Round text="Markdown definition" as="narrowPinned" />
          <Terminal.Hover at={narrowPinned.control} />
          <Terminal.WaitForText text="Follow running component" />
          <Terminal.Screenshot name="follow-72x20" />
          <Terminal.Click at={narrowPinned.control} />
          <Repl.Panes.Round text="<Sleep" brackets={0x7fd3e8} as="narrowResumed" />
          <AssertEquals actual={narrowResumed.control} expected={undefined} />
          <Terminal.Hover at={{row: 0, column: 0}} />
          <Terminal.WaitForText text="Follow running component" present={false} />
          <Terminal.WaitForText text="▶" as="timerRow" />
          <Terminal.Scroll at={timerRow} delta={-20} />
          <Terminal.WaitForText text="Checkout receipt" as="anchor" />

          ```sh exec silent
          while [ ! -f at-exit ]; do sleep 0.05; done
          ```

          <Terminal.WaitForText text="Checkout receipt" at={anchor} as="afterScroll" />
          <Repl.Panes.Round text="Checkout receipt" as="scrolled" />
          <AssertEquals actual={narrow.source.split("\n").find(line => line.includes('<Sleep duration="10s" />')).indexOf('<Sleep duration="10s" />')} expected={scrolled.source.split("\n").find(line => line.includes("# Checkout receipt")).indexOf("# Checkout receipt")} />
          <AssertEquals actual={scrolled.body.includes("<Demo")} expected={false} />
          <AssertEquals actual={scrolled.body.includes("◀ EXIT")} expected={false} />
          <Terminal.Click at={scrolled.control} />
          <Terminal.Resize columns={160} rows={36} />
          <Terminal.WaitForText text="Sessions" row={2} />
          <Terminal.WaitForText text="Output ──" as="exitOutput" />
          <Terminal.WaitForText text="Taxable amount: $20.00" column={exitOutput.column + 3} as="taxable" />
          <Terminal.Scroll at={taxable} delta={4} />
          <Repl.Panes.Round text="Local tax rate: 8%" as="exit" />
          <Terminal.WaitForText text="› DemoSalesTax" row={3} as="sales" />
          <Terminal.Click at={sales} />
          <Repl.Panes.Round text="Markdown definition" as="pinned" />
          <File path="release-exit">return to the SalesTax timer</File>

          ```sh exec silent
          while [ ! -f tax-rate-returned ]; do sleep 0.05; done
          ```
          <Terminal.Click at={pinned.control} />
          <Repl.Panes.Round text={'<Sleep duration="6s" />'} brackets={0x7fd3e8} as="returned" />
          <AssertEquals actual={returned.brackets.filter(one => one.line.includes("<DemoTaxRate />")).map(one => one.foreground)} expected={[0x5aa87c]} />
          <AssertEquals actual={/● ACTIVE|● WAITING|◀ EXIT|✓ SETTLED/.test(returned.source.split("\n").find(line => line.includes("<DemoTaxRate />")))} expected={false} />
          <AssertEquals actual={returned.output.includes("Local tax rate: 8%")} expected={false} />
          <Terminal.Screenshot name="salestax-return" />
          <File path="frames.json"><Json value={{wide, narrow, timer, resumedTimer, deepest, scrolled, exit, returned, anchor, afterScroll}} /></File>
          <Terminal.WaitForText text="1 ✓" timeout="45s" />
          <Terminal.Resize columns={160} rows={64} />
          <Terminal.WaitForText text="Receipt ready." />
          <Repl.Panes.Round text="Checkout receipt" as="completed" />
          <AssertEquals actual={completed.output.split("\n").map(line => line.trim()).filter(line => line && !/^─+$/.test(line))} expected={receiptLines} />
        </XMD.Repl>
      </XMD.Build>
    </Dir>
  </Test>

  <Test name="The inspected SalesTax definition remains pinned until Completed opens the final receipt" timeout="135s">
    <Dir path="pin">
      <Cwd as="components" />
      <Each in={demoCalls} let="call">
        <Let as="source" value={call === "DemoSalesTax" ? demoSources[call].replace("<Sleep ", "<Sleep" + "\n".repeat(18) + "  ") : demoSources[call]} />
        <File path={call + ".md"}>{source}</File>
      </Each>
      <XMD.Build checkout={checkout}>
        <XMD.Repl columns={240} rows={64} include={[components]} plugins={[checkout + "/" + directory + "/tax-rate.ts"]}>
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={"<DemoCheckout />"} />
          <Terminal.WaitForText text="<DemoCheckout />" />
          <Terminal.WaitForText text="Submit" as="submit" />
          <Terminal.Click at={submit} />

          ```sh exec silent
          while [ ! -f at-tax-rate ]; do sleep 0.05; done
          ```

          <File path="DemoSalesTax.md">The definition changed after admission.</File>
          <Terminal.WaitForText text="› DemoSalesTax" row={2} as="sales" />
          <Terminal.Click at={sales} />
          <Repl.Panes.Round text="Markdown definition" as="admitted" />
          <AssertEquals actual={admitted.body.includes("The definition changed")} expected={false} />
          <AssertStringIncludes actual={admitted.body} expected="Taxable amount: $20.00" />
          <Terminal.Resize columns={72} rows={20} />
          <Terminal.WaitForText text="Markdown definition" as="caption" />
          <Terminal.Scroll at={caption} delta={20} />
          <Repl.Panes.Round text="Sales tax: $1.60" as="selected" />
          <AssertEquals actual={selected.body.includes("Markdown definition")} expected={false} />
          <AssertEquals actual={selected.focus !== undefined} expected={true} />
          <Terminal.Screenshot name="salestax-source" />
          <File path="release-tax-rate">let the selected caller return</File>

          ```sh exec silent
          while [ ! -f tax-rate-returned ]; do sleep 0.05; done
          ```

          <Repl.Panes.Round text="Sales tax: $1.60" as="childReturned" />
          <Terminal.Screenshot name="salestax-childReturned" />

          ```sh exec silent
          while [ ! -f sales-tax-returned ]; do sleep 0.05; done
          ```

          <Repl.Panes.Round text="Sales tax: $1.60" as="callerReturned" />
          <Terminal.Screenshot name="salestax-callerReturned" />
          <Terminal.WaitForText text="1 ✓" timeout="45s" />
          <Repl.Panes.Round text="Sales tax: $1.60" as="finished" />
          <AssertStringIncludes actual={finished.heading} expected="Completed" />
          <Terminal.Screenshot name="salestax-pinned-completed" />
          <Terminal.Click at={finished.control} />
          <Terminal.Resize columns={160} rows={64} />
          <Repl.Panes.Round text="Checkout receipt" as="completed" />
          <Let as="output" value={completed.output.split("\n").map(line => line.trim()).filter(line => line && !/^─+$/.test(line))} />
          <AssertEquals actual={output} expected={receiptLines} />
          <Terminal.Screenshot name="taxrate-receipt" />
          <Terminal.WaitForText text="Output ─" />
          <Repl.Panes.Round text="<DemoCheckout />" brackets={0x5aa87c} as="returnedSource" />
          <AssertEquals actual={returnedSource.brackets.map(one => one.foreground)} expected={[0x5aa87c]} />
          <Terminal.Screenshot name="checkout-source-160x64" />
          <File path="frames.json"><Json value={{selected, childReturned, callerReturned, finished, completed, output}} /></File>
        </XMD.Repl>
      </XMD.Build>
    </Dir>
  </Test>


  ## Read the acknowledged terminal frames

  The parcel and checkout journeys above save pane readings in this run’s temporary directory.
  Each scenario compares the frames for one transition. Both parcel sizes run the same assertions.

  <Each in={[72, 160]} let="width">
    <Scenario title="B takes the exact slot of the self-closing A at both widths">
      <Given description="The invoice has a self-closing A.">
        <File path={"invoice-" + width + "/frames.json"} as="raw" />
        <Let as="journey" value={JSON.parse(raw)} />
      </Given>
      <When description="B enters the authored slot.">
        <Let as="frame" value={journey.held} />
        <Let as="lines" value={frame.body.split("\n")} />
        <Let as="at" value={lines.findIndex(line => line.includes("<B />"))} />
      </When>
      <Then description="The parcel occupies the authored column.">
        <AssertEquals actual={lines[at].indexOf("<B />")} expected={journey.column} />
      </Then>
      <Then description="The A wrapper is absent.">
        <AssertEquals actual={frame.body.includes("<A />")} expected={false} />
      </Then>
      <Then description="The surrounding prose brackets the slot.">
        <AssertEquals actual={[lines[at - 1].slice(journey.margin), lines[at + 1].slice(journey.margin)]} expected={[journey.first, journey.last]} />
      </Then>
      <Then description="The breadcrumb reaches B.">
        <AssertStringIncludes actual={frame.heading} expected={"Round 1 › A › B"} />
      </Then>
    </Scenario>

    <Scenario title="B settles in A’s slot and its text reaches Output when A returns">
      <Given description="The invoice has a self-closing A.">
        <File path={"invoice-" + width + "/frames.json"} as="raw" />
        <Let as="journey" value={JSON.parse(raw)} />
        <File path={"invoice-" + width + "/settled.json"} as="rawSettled" />
      </Given>
      <When description="B returns its parcel count while A still runs.">
        <Let as="frame" value={journey.returned} />
        <Let as="lines" value={frame.source.split("\n")} />
        <Let as="at" value={lines.findIndex(line => line.includes("<B />"))} />
      </When>
      <Then description="B keeps the authored column with its succeeded brackets.">
        <AssertEquals actual={lines[at].indexOf("<B />")} expected={journey.column} />
        <AssertEquals actual={frame.brackets.map(one => one.foreground)} expected={[0x5aa87c]} />
      </Then>
      <Then description="The A wrapper is absent and the breadcrumb returns to A.">
        <AssertEquals actual={frame.source.includes("<A />")} expected={false} />
        <AssertMatch actual={frame.heading} expected={/^Round 1 › A$/} />
      </Then>
      <Then description="The surrounding prose brackets the slot.">
        <AssertEquals actual={[lines[at - 1].slice(journey.margin), lines[at + 1].slice(journey.margin)]} expected={[journey.first, journey.last]} />
      </Then>
      <Then description="The count is not in Output until A returns it to the root.">
        <AssertEquals actual={frame.output.includes("Parcel counted.")} expected={false} />
        <AssertEquals actual={JSON.parse(rawSettled).output.split("\n").map(line => line.trim()).filter(line => line && !/^─+$/.test(line))} expected={[journey.first, "Parcel counted.", journey.last]} />
      </Then>
    </Scenario>

    <Scenario title="Authored C keeps its two-cell content indent at both widths">
      <Given description="The packing list has a paired C.">
        <File path={"packing-" + width + "/frames.json"} as="raw" />
        <Let as="journey" value={JSON.parse(raw)} />
      </Given>
      <When description="B enters the authored slot.">
        <Let as="frame" value={journey.held} />
        <Let as="lines" value={frame.body.split("\n")} />
        <Let as="at" value={lines.findIndex(line => line.includes("<B />"))} />
      </When>
      <Then description="The parcel occupies the authored column.">
        <AssertEquals actual={lines[at].indexOf("<B />")} expected={journey.column} />
      </Then>
      <Then description="The child is inset two cells from C.">
        <AssertEquals actual={journey.column - lines[at - 1].indexOf("<C>")} expected={2} />
      </Then>
      <Then description="C closes immediately below it.">
        <AssertEquals actual={lines[at + 1].indexOf("</C>")} expected={journey.margin} />
      </Then>
      <Then description="The surrounding prose brackets the slot.">
        <AssertEquals actual={[lines[at - 2].slice(journey.margin), lines[at + 2].slice(journey.margin)]} expected={[journey.first, journey.last]} />
      </Then>
      <Then description="The breadcrumb reaches B.">
        <AssertStringIncludes actual={frame.heading} expected={"Round 1 › C › B"} />
      </Then>
    </Scenario>

    <Scenario title="B settles inside the paired C and its text reaches Output when C returns">
      <Given description="The packing list has a paired C.">
        <File path={"packing-" + width + "/frames.json"} as="raw" />
        <Let as="journey" value={JSON.parse(raw)} />
        <File path={"packing-" + width + "/settled.json"} as="rawSettled" />
      </Given>
      <When description="B returns its parcel count while C exits.">
        <Let as="frame" value={journey.returned} />
        <Let as="lines" value={frame.source.split("\n")} />
        <Let as="at" value={lines.findIndex(line => line.includes("<B />"))} />
      </When>
      <Then description="B keeps the authored column; C stays running around it.">
        <AssertEquals actual={lines[at].indexOf("<B />")} expected={journey.column} />
        <AssertEquals actual={frame.brackets.map(one => one.foreground)} expected={[0x7fd3e8, 0x5aa87c, 0x7fd3e8]} />
        <AssertMatch actual={frame.heading} expected={/^Round 1 › C$/} />
      </Then>
      <Then description="The count is not in Output until C returns it to the root.">
        <AssertEquals actual={frame.output.includes("Parcel counted.")} expected={false} />
        <AssertEquals actual={JSON.parse(rawSettled).output.split("\n").map(line => line.trim()).filter(line => line && !/^─+$/.test(line))} expected={[journey.first, "Parcel counted.", journey.last]} />
      </Then>
      <Then description="The child is inset two cells from C.">
        <AssertEquals actual={journey.column - lines[at - 1].indexOf("<C>")} expected={2} />
      </Then>
      <Then description="C closes immediately below it.">
        <AssertEquals actual={lines[at + 1].indexOf("</C>")} expected={journey.margin} />
      </Then>
      <Then description="The surrounding prose brackets the slot.">
        <AssertEquals actual={[lines[at - 2].slice(journey.margin), lines[at + 2].slice(journey.margin)]} expected={[journey.first, journey.last]} />
      </Then>
    </Scenario>

  </Each>

  <Scenario title="Only the deepest Sleep runs beneath the complete execution breadcrumb">
    <Given description="The five checkout definitions have expanded.">
      <File path="checkout/frames.json" as="raw" />
      <Let as="journey" value={JSON.parse(raw)} />
    </Given>
    <When description="The ten-second timer starts.">
      <Let as="frames" value={[journey.wide, journey.narrow]} />
    </When>
    <Then description="Both widths show every caller in order.">
      <AssertEquals actual={frames.every(frame => frame.heading.includes(demoCalls.join(" › ")))} expected={true} />
    </Then>
    <Then description="Only the timer has the instruction marker and running brackets.">
      <AssertEquals actual={frames.every(frame => frame.body.split("▶").length === 2 && /▶ +<Sleep duration="10s" \/>$/m.test(frame.body))} expected={true} />
      <AssertEquals actual={frames.map(frame => frame.brackets.filter(one => one.foreground === 0x7fd3e8).length)} expected={[1, 1]} />
    </Then>
    <Then description="The reading repeats no active badge; the footer says Running.">
      <AssertEquals actual={frames.map(frame => [frame.body.includes("ACTIVE"), frame.bar.startsWith("● Round 1  ")])} expected={[[false, true], [false, true]]} />
    </Then>
  </Scenario>

  <Scenario title="A return folds just the call that produced the rate">
    <Given description="The rate is held inside SalesTax.">
      <File path="checkout/frames.json" as="raw" />
      <Let as="journey" value={JSON.parse(raw)} />
    </Given>
    <When description="The tax rate returns.">
      <Let as="source" value={journey.returned.source} />
    </When>
    <Then description="TaxRate folds back to its authored call and the SalesTax timer follows it.">
      <AssertMatch actual={source} expected={/<DemoTaxRate \/>[\s\S]*▶[^\n]*<Sleep duration="6s" \/>\n[\s\S]*Sales tax: \$1\.60/} />
      <AssertEquals actual={source.includes("Local tax rate: 8%")} expected={false} />
      <AssertEquals actual={journey.returned.brackets.filter(one => one.foreground === 0x7fd3e8).map(one => one.line.includes('<Sleep duration="6s" />'))} expected={[true]} />
    </Then>
  </Scenario>

  <Scenario title="Following scrolls only far enough to reveal the instruction">
    <Given description="The Round pane is 72 columns wide and 20 rows high.">
      <File path="checkout/frames.json" as="raw" />
      <Let as="journey" value={JSON.parse(raw)} />
    </Given>
    <When description="The narrow pane follows the timer.">
      <Let as="rows" value={journey.narrow.source.trimEnd().split("\n")} />
    </When>
    <Then description="The timer occupies the last document row.">
      <AssertMatch actual={rows.at(-1)} expected={/▶ +<Sleep duration="10s" \/>$/} />
    </Then>
  </Scenario>

  <Scenario title="Reading above live holds the screen row">
    <Given description="The reader has scrolled up to the receipt heading.">
      <File path="checkout/frames.json" as="raw" />
      <Let as="journey" value={JSON.parse(raw)} />
    </Given>
    <When description="TaxRate reaches its exit while the reader is scrolled up.">
      <Let as="after" value={journey.afterScroll} />
    </When>
    <Then description="The checkout heading keeps its screen coordinates.">
      <AssertEquals actual={after} expected={journey.anchor} />
    </Then>
  </Scenario>

  <Scenario title="Inspect the recorded definition from the breadcrumb">
    <Given description="Five component names appear in the checkout breadcrumb.">
      <Let as="calls" value={demoCalls} />
    </Given>
    <When description="Open each saved source by pointer or keyboard.">
      <Let as="expected" value={demoSources} />
    </When>
    <Then description="The pane shows the admitted definition including its original line breaks.">
      <Each in={calls} let="call">
        <File path={"checkout/" + call + ".json"} as="raw" />
        <Let as="lines" value={JSON.parse(raw).body.split("\n").map(line => line.replace(/^\s*│ {0,2}/, "").trimEnd())} />
        <AssertStringIncludes actual={lines.join("\n")} expected={expected[call].trimEnd()} />
      </Each>
    </Then>
  </Scenario>

  <Scenario title="An invocation-only record identifies its provenance">
    <Given description="The timer has no saved Markdown definition.">
      <File path="checkout/frames.json" as="raw" />
      <Let as="journey" value={JSON.parse(raw)} />
    </Given>
    <When description="Open the timer from the breadcrumb.">
      <Let as="lines" value={journey.timer.body.split("\n").map(line => line.replace(/^\s*│ {0,2}/, "").trim()).filter(Boolean)} />
    </When>
    <Then description="The caption and call identify the inspected source.">
      <AssertEquals actual={lines} expected={["Invocation", '<Sleep duration="10s" />']} />
    </Then>
  </Scenario>

  <Scenario title="A pinned reader stays put across a return or completion">
    <Given description="The SalesTax source is scrolled to its final line.">
      <File path="pin/frames.json" as="raw" />
      <Let as="journey" value={JSON.parse(raw)} />
    </Given>
    <When description="The child, the selected caller and the Round finish.">
      <Let as="frames" value={[journey.childReturned, journey.callerReturned, journey.finished]} />
    </When>
    <Then description="All three frames retain the scrolled source.">
      <AssertEquals actual={frames.map(frame => frame.body)} expected={frames.map(() => journey.selected.body)} />
    </Then>
    <Then description="Each boundary preserves the focused breadcrumb.">
      <AssertEquals actual={frames.map(frame => frame.focus)} expected={frames.map(() => journey.selected.focus)} />
    </Then>
  </Scenario>

  <Scenario title="Running follows the instruction active at activation">
    <Given description="The reader has pinned an ancestor source.">
      <File path="checkout/frames.json" as="raw" />
      <Let as="journey" value={JSON.parse(raw)} />
    </Given>
    <When description="Resume at the leaf and again in its caller.">
      <Let as="frames" value={[journey.resumedTimer, journey.returned]} />
    </When>
    <Then description="Each activation shows its current timer.">
      <AssertEquals actual={frames.map(frame => frame.body.split("\n").find(line => line.includes("▶")).split('duration="')[1].split('"')[0])} expected={["10s", "6s"]} />
    </Then>
  </Scenario>

  <Scenario title="Completed opens the receipt">
    <Given description="SalesTax remains pinned at completion.">
      <File path="pin/frames.json" as="raw" />
      <Let as="journey" value={JSON.parse(raw)} />
    </Given>
    <When description="Activate Completed in the pinned source.">
      <Let as="lines" value={journey.output} />
    </When>
    <Then description="The final receipt contains all nine lines in order.">
      <AssertEquals actual={lines} expected={receiptLines} />
    </Then>
  </Scenario>

  <Scenario title="A substituted call stays absent during exit">
    <Given description="TaxRate has given its call site to its definition.">
      <File path="checkout/frames.json" as="raw" />
      <Let as="journey" value={JSON.parse(raw)} />
    </Given>
    <When description="The substituted TaxRate reaches exit.">
      <Let as="body" value={journey.exit.body} />
    </When>
    <Then description="The wrapper stays absent.">
      <AssertEquals actual={body.includes("<DemoTaxRate")} expected={false} />
    </Then>
    <Then description="The returned rate has no exit badge.">
      <AssertEquals actual={body.includes("◀ EXIT")} expected={false} />
    </Then>
  </Scenario>

  <Scenario title="Running is discoverable while inspecting source">
    <Given description="The SalesTax source is pinned.">
      <File path="checkout/DemoSalesTax.json" as="raw" />
      <Let as="source" value={JSON.parse(raw)} />
    </Given>
    <When description="Focus the top-right running control.">
      <File path="checkout/tooltip.json" as="tip" />
    </When>
    <Then description="The control shows the lowercase running label.">
      <AssertStringIncludes actual={source.heading} expected={"● running"} />
    </Then>
    <Then description="The button uses lifecycle-active cyan.">
      <AssertEquals actual={source.controlForeground} expected={0x7fd3e8} />
    </Then>
    <Then description="The tooltip text was found on the terminal screen.">
      <AssertEquals actual={JSON.parse(tip).tip.row} expected={JSON.parse(tip).control.row + 1} />
    </Then>
  </Scenario>
</TempDir>

## Round activity and footer

While a Round runs, one row at the bottom of the Round pane names it, what it is doing and how long that has taken. The action row below it offers **+ New Round** at the left, and **Pause** beside **Stop** at the right. The time sits above **Stop**, which keeps one free cell after its name: that cell ends in the time's last column, one cell inside the pane's right edge. The row, Pause and Stop leave when the Round settles.

<Let as="longTool" value="Read examples/repl-bench/fixtures/round-expansion/saturday-pickup-cart-with-a-long-name.md" />

The cells where the activity row and the action row end, then the pane's last column, as each size draws them.

<Let as="footerEnds" value={{"160x36": [{row: 31, column: 88}, {row: 33, column: 87}, 89], "72x20": [{row: 16, column: 70}, {row: 17, column: 69}, 71]}} />

<Each in={[[160, 36], [72, 20]]} let="size">
  <Test name={"A long agent tool label shortens beside its time at " + size.join("×")} timeout="60s">
    <TempDir>
      <File path="tool-label">{longTool}</File>
      <XMD.Build checkout={checkout}>
        <XMD.Repl columns={size[0]} rows={size[1]} plugins={[checkout + "/" + directory + "/provider.ts"]}>
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={report} />
          <Terminal.WaitForText text="File the finding with the checkout review." />
          <Terminal.WaitForText text="Submit" as="submit" />
          <Terminal.Click at={submit} />
          <Terminal.WaitForText text="● Round 1  " />

          ```sh exec silent
          while [ ! -f at-session ]; do sleep 0.05; done
          ```

          <File path="release-session">enter Prompt</File>

          ```sh exec silent
          while [ ! -f waiting-1 ]; do sleep 0.05; done
          ```

          <Repl.Panes.Round text="" as="expanding" />
          <AssertMatch actual={expanding.bar} expected={/^● Round 1 {2}\S/} />
          <AssertEquals actual={[expanding.barEnd, expanding.actionsEnd, expanding.right]} expected={footerEnds[size.join("x")]} />
          <File path="release-1">first delta</File>

          ```sh exec silent
          while [ ! -f waiting-2 ]; do sleep 0.05; done
          ```

          <File path="release-2">long tool</File>

          ```sh exec silent
          while [ ! -f waiting-3 ]; do sleep 0.05; done
          ```

          <Terminal.WaitForText text="● Round 1  Read examples" />
          <Repl.Panes.Round text="" as="tool" />
          <AssertMatch actual={tool.bar} expected={/^● Round 1 {2}Read examples\/\S*…$/} />
          <AssertEquals actual={longTool.startsWith(tool.bar.replace("● Round 1  ", "").split("…")[0])} expected={true} />
          <AssertMatch actual={tool.actions} expected={/^(?:>\s*)?\+ New Round\s+Pause\s+Stop$/} />
          <AssertEquals actual={[tool.barEnd, tool.actionsEnd, tool.right]} expected={footerEnds[size.join("x")]} />
          <AssertEquals actual={[tool.actionsEnd.column - tool.barEnd.column, tool.actionsEnd.row - tool.barEnd.row, tool.right - tool.actionsEnd.column]} expected={[-1, size[0] === 72 ? 1 : 2, 2]} />
          <Terminal.Screenshot name={"long-tool-" + size.join("x")} />
          <File path="release-3">second delta</File>
          <File path="release-4">settle</File>

          ```sh exec silent
          while [ ! -f returned ]; do sleep 0.05; done
          ```

          <Terminal.WaitForText text="● Round 1  Read" present={false} />
          <Repl.Panes.Round text="" as="returned" />
          <AssertMatch actual={returned.bar} expected={/^● Round 1 {2}\S/} />
          <File path="finish">finish</File>
          <Terminal.WaitForText text="1 ✓" />
          <Terminal.WaitForText text="Stop" present={false} />
        </XMD.Repl>
      </XMD.Build>
    </TempDir>
  </Test>
</Each>

## Source beside a running tool

The Prompt names a path longer than the pane, so its rows fill the reading to the last cell. The provider holds before its tool starts, while the tool runs and after it finishes. The same Source rows stay in place throughout.

<File path={directory + "/long-prompt.md"} as="longPrompt" />

Each Source row starts with the execution rail or the current instruction's marker, two cells inside the pane.

<Let as="railed" value={/^ {2}[│▶]/} />

<Each in={[[160, 36], [72, 20]]} let="size">
  <Test name={"A long Prompt keeps its full-width rows while a tool runs at " + size.join("×")} timeout="60s">
    <TempDir>
      <File path="tool-label">Read cart.md</File>
      <File path="hold-answer">hold</File>
      <XMD.Build checkout={checkout}>
        <XMD.Repl columns={size[0]} rows={size[1]} plugins={[checkout + "/" + directory + "/provider.ts"]}>
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={longPrompt.trimEnd()} />
          <Terminal.WaitForText text="Release checkout." />
          <Terminal.WaitForText text="Submit" as="submit" />
          <Terminal.Click at={submit} />

          ```sh exec silent
          while [ ! -f waiting-1 ]; do sleep 0.05; done
          ```

          <File path="release-1">first delta</File>

          ```sh exec silent
          while [ ! -f waiting-2 ]; do sleep 0.05; done
          ```

          <Repl.Panes.Round text="<Prompt text=" as="before" />
          <AssertMatch actual={before.bar} expected={/^● Round 1 {2}\S/} />
          <Let as="rows" value={before.source.split("\n")} />
          <AssertEquals actual={rows.filter(row => row.startsWith("  ▶      <Prompt text=")).length} expected={1} />
          <AssertEquals actual={rows.filter(row => row && !railed.test(row))} expected={[]} />
          <Terminal.Screenshot name={"source-before-tool-" + size.join("x")} />

          Source follows the Prompt only as far as its first row. One wheel step brings the wrapped path into view; the longest row ends two cells inside the pane's last column.

          <Terminal.WaitForText text="Mara opens the counter" as="note" />
          <Terminal.Scroll at={note} delta={1} />
          <Repl.Panes.Round text="checkout/saturday" as="path" />
          <Let as="source" value={path.source.split("\n")} />
          <AssertEquals actual={source.filter(row => row && !railed.test(row))} expected={[]} />
          <Let as="longest" value={source.reduce((longest, row) => row.length > longest.length ? row : longest).trim()} />
          <Terminal.WaitForText text={longest} as="edge" />
          <AssertEquals actual={edge.column + longest.length - 1} expected={path.right - 2} />

          <File path="release-2">start the tool</File>
          <Terminal.WaitForText text="● Round 1  Read cart.md" />
          <Repl.Panes.Round text="checkout/saturday" as="during" />
          <AssertEquals actual={during.bar} expected="● Round 1  Read cart.md" />
          <AssertMatch actual={during.actions} expected={/^(?:>\s*)?\+ New Round\s+Pause\s+Stop$/} />
          <AssertEquals actual={during.source} expected={path.source} />
          <Terminal.Screenshot name={"source-during-tool-" + size.join("x")} />

          <File path="release-3">second delta</File>
          <File path="release-4">finish the tool</File>

          ```sh exec silent
          while [ ! -f waiting-answer ]; do sleep 0.05; done
          ```

          <Terminal.WaitForText text="● Round 1  Read" present={false} />
          <Repl.Panes.Round text="checkout/saturday" as="after" />
          <AssertMatch actual={after.bar} expected={/^● Round 1 {2}\S/} />
          <AssertMatch actual={after.actions} expected={/^(?:>\s*)?\+ New Round\s+Pause\s+Stop$/} />
          <AssertEquals actual={after.source} expected={path.source} />
          <Terminal.Screenshot name={"source-after-tool-" + size.join("x")} />

          <File path="release-answer">return the answer</File>
          <Terminal.WaitForText text="1 ✓" />
          <Terminal.WaitForText text="Stop" present={false} />
        </XMD.Repl>
      </XMD.Build>
    </TempDir>
  </Test>

  <Test name={"Stop ends the Round while its tool runs at " + size.join("×")} timeout="60s">
    <TempDir>
      <File path="tool-label">Read cart.md</File>
      <XMD.Build checkout={checkout}>
        <XMD.Repl columns={size[0]} rows={size[1]} plugins={[checkout + "/" + directory + "/provider.ts"]}>
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={longPrompt.trimEnd()} />
          <Terminal.WaitForText text="Release checkout." />
          <Terminal.WaitForText text="Submit" as="submit" />
          <Terminal.Click at={submit} />
          <File path="release-1">first delta</File>
          <File path="release-2">start the tool</File>
          <Terminal.WaitForText text="● Round 1  Read cart.md" />
          <Repl.Panes.Round text="<Prompt text=" as="held" />
          <Terminal.WaitForText text="Stop" row={held.actionsEnd.row} as="stop" />
          <AssertEquals actual={stop.column + "Stop".length - 1} expected={held.actionsEnd.column} />
          <Terminal.Click at={stop} />
          <Terminal.WaitForText text="1 -" row={size[1] - 1} />
          <Terminal.WaitForText text="Stop" present={false} />
          <Terminal.WaitForText text="● Round 1  " present={false} />
        </XMD.Repl>
      </XMD.Build>
    </TempDir>
  </Test>
</Each>

<Let as="parcelRun" select="code">
~~~~xmd
<Parcel />

```sh exec silent
printf ready > at-parcel-run
while [ ! -f release-parcel-run ]; do sleep 0.05; done
```

<Fail message="Missing." />

<Label />
~~~~
</Let>

<Each in={[[160, 36], [72, 20]]} let="size">
  <Test name={"Each instruction keeps its own outcome live, settled and reopened at " + size.join("×")} timeout="90s">
    <TempDir>
      <Cwd as="parcels" />
      <File path="Parcel.md">Parcel one counted.</File>
      <File path="Label.md">Label printed.</File>
      <XMD.Build checkout={checkout}>
        <XMD.Repl columns={size[0]} rows={size[1]} include={[parcels]} expectExit={true} as="closed">
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={parcelRun.trimEnd()} />
          <Terminal.WaitForText text="<Label />" />
          <Terminal.WaitForText text="Submit" as="submit" />
          <Terminal.Click at={submit} />

          ```sh exec silent
          while [ ! -f at-parcel-run ]; do sleep 0.05; done
          ```

          <Repl.Panes.Round text="Parcel one counted." as="held" />
          <AssertEquals actual={held.source.includes("<Parcel")} expected={true} />
          <AssertEquals actual={held.brackets.filter(one => one.line.includes("<Parcel")).map(one => one.foreground)} expected={[0x5aa87c]} />

          Source has eleven rows; at 72×20 it shows five. Scrolling past its end brings the last instructions into view.

          <Terminal.Scroll at={{row: 5, column: held.right - 10}} delta={10} />
          <Repl.Panes.Round text="<Label />" as="heldEnd" />
          <AssertEquals actual={heldEnd.brackets.filter(one => !one.line.includes("<Parcel")).map(one => [one.line.replace(/^[│×▶]\s*/, "").slice(0, 6), one.foreground])} expected={[["<Fail ", 0x4e8b9c], ["<Label", 0x4e8b9c]]} />
          <Terminal.Screenshot name={"parcel-run-held-" + size.join("x")} />
          <File path="release-parcel-run">fail</File>
          <Terminal.WaitForText text="1 ×" />
          <Terminal.WaitForText text="Output ─" />
          <Terminal.Scroll at={{row: 5, column: held.right - 10}} delta={10} />
          <Repl.Panes.Round text="<Label />" as="settled" />
          <AssertEquals actual={settled.brackets.filter(one => !one.line.includes("<Parcel")).map(one => [one.line.replace(/^[│×▶]\s*/, "").slice(0, 6), one.foreground])} expected={[["<Fail ", 0xc2766e], ["<Label", 0x495259]]} />
          <AssertMatch actual={settled.source} expected={/^ {2}× {2}<Fail message="Missing\." \/>$/m} />
          <Terminal.Screenshot name={"parcel-run-settled-source-" + size.join("x")} />
          <Terminal.WaitForText text="XMD REPL" row={0} as="details" />
          <Terminal.Click at={details} />
          <Terminal.WaitForText text="Exit REPL" as="exit" />
          <Terminal.Click at={exit} />
        </XMD.Repl>
        <XMD.Repl resume={closed.resume} include={[parcels]}>
          <Terminal.WaitForText text="1 ×" />
          <Terminal.WaitForText text="Output ─" />
          <Terminal.Scroll at={{row: 5, column: held.right - 10}} delta={10} />
          <Repl.Panes.Round text="<Label />" as="reopened" />
          <AssertEquals actual={reopened.brackets} expected={settled.brackets} />
          <Terminal.Screenshot name={"parcel-run-reopened-source-" + size.join("x")} />
        </XMD.Repl>
      </XMD.Build>
    </TempDir>
  </Test>
</Each>

<Let as="failing" select="code">
~~~~xmd
Before the missing parcel.

```sh exec silent
printf ready > at-fail
while [ ! -f release-fail ]; do sleep 0.05; done
```

<Fail message="The parcel is missing." />
~~~~
</Let>

<Each in={[[160, 36], [72, 20]]} let="size">
  <Test name={"A failed Round loses Stop at " + size.join("×")} timeout="60s">
    <TempDir>
      <XMD.Build checkout={checkout}>
        <XMD.Repl columns={size[0]} rows={size[1]}>
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={failing.trimEnd()} />
          <Terminal.WaitForText text="The parcel is missing." />
          <Terminal.WaitForText text="Submit" as="submit" />
          <Terminal.Click at={submit} />

          ```sh exec silent
          while [ ! -f at-fail ]; do sleep 0.05; done
          ```

          <Repl.Panes.Round text="Before the missing parcel." as="held" />
          <AssertMatch actual={held.bar} expected={/^● Round 1 {2}\S/} />
          <AssertMatch actual={held.actions} expected={/^(?:>\s*)?\+ New Round\s+Pause\s+Stop$/} />
          <Terminal.Screenshot name={"failing-" + size.join("x")} />
          <File path="release-fail">fail</File>
          <Terminal.WaitForText text="1 ×" />
          <Terminal.WaitForText text="Stop" present={false} />
          <Repl.Panes.Round text="Before the missing parcel." as="failed" />
          <AssertStringIncludes actual={failed.heading} expected="× failed" />
          <AssertEquals actual={failed.bar} expected="" />
          <AssertMatch actual={failed.actions} expected={/^(?:>\s*)?\+ New Round$/} />
          <Terminal.Screenshot name={"failed-" + size.join("x")} />
        </XMD.Repl>
      </XMD.Build>
    </TempDir>
  </Test>
</Each>

<Each in={[[160, 36], [72, 20]]} let="size">
  <Test name={"Stop answers at its last cell under the running time at " + size.join("×")} timeout="60s">
    <TempDir>
      <XMD.Build checkout={checkout}>
        <XMD.Repl columns={size[0]} rows={size[1]}>
          <Repl.Focus.Draft />
          <Terminal.Key key="Enter" />
          <Terminal.Type text={failing.trimEnd()} />
          <Terminal.WaitForText text="The parcel is missing." />
          <Terminal.WaitForText text="Submit" as="submit" />
          <Terminal.Click at={submit} />

          ```sh exec silent
          while [ ! -f at-fail ]; do sleep 0.05; done
          ```

          <Repl.Panes.Round text="Before the missing parcel." as="held" />
          <AssertEquals actual={[held.barEnd, held.actionsEnd, held.right]} expected={footerEnds[size.join("x")]} />
          <Terminal.WaitForText text="Stop" row={held.actionsEnd.row} as="stop" />
          <AssertEquals actual={stop.column + "Stop".length - 1} expected={held.actionsEnd.column} />
          <Terminal.Screenshot name={"stop-under-running-" + size.join("x")} />
          <Terminal.Click at={held.actionsEnd} />
          <Terminal.WaitForText text="1 -" row={size[1] - 1} />
          <Terminal.WaitForText text="Stop" present={false} />
        </XMD.Repl>
      </XMD.Build>
    </TempDir>
  </Test>
</Each>

<Test name="A Sidekick-started Round shows the same footer and stays linked in chat" timeout="90s">
  <TempDir>
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={160} rows={36} sidekick-agent={checkout + "/" + directory + "/sidekick-round.md"}>
        <Terminal.Focus target="sidekick-composer" />
        <Terminal.Type text="Count the Saturday parcels." />
        <Terminal.Region name="sidekick-composer">
          <Terminal.WaitForText text="Count the Saturday parcels." />
        </Terminal.Region>
        <Terminal.Key key="Enter" />

        ```sh exec silent
        while [ ! -f at-sidekick-round ]; do sleep 0.05; done
        ```

        <Terminal.WaitForText text="Round 1" row={2} />
        <Repl.Panes.Round text="Sidekick parcel count." as="running" />
        <AssertMatch actual={running.bar} expected={/^● Round 1 {2}\S/} />
        <AssertMatch actual={running.actions} expected={/^(?:>\s*)?\+ New Round\s+Pause\s+(?:>\s*)?Stop$/} />
        <AssertEquals actual={running.heading.includes("● running")} expected={false} />
        <Terminal.Screenshot name="sidekick-round-running" />
        <File path="release-sidekick-round">finish</File>
        <Terminal.WaitForText text="The parcel Round finished." />
        <Terminal.WaitForText text="Stop" present={false} />
        <Terminal.WaitForText text="[R] Round 1 · ✓ completed ›" />
        <Terminal.Screenshot name="sidekick-round-settled" />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>
