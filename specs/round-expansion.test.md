# Follow a running Round

Follow the two-mug order through the production REPL. The fixture waits at each call and return so you can read the breadcrumb, body and running status from the same Round pane frame.

<Cwd as="checkout" />
<Let as="directory" value="examples/repl-bench/fixtures/round-expansion" />
<File path={directory + "/order.md"} as="order" />
<File path={directory + "/entry.md"} as="report" />

<Let as="documentTitles" value={["Saturday market order", "Checkout receipt M-42", "Order totals", "Sales tax calculation", "Saturday pickup schedule"]} />

## Two mugs for Saturday pickup

<Test name="Checkout and pickup return to their places in the Saturday order" timeout="60s">
  <TempDir>
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={240} rows={64} include={[checkout + "/" + directory]}>
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={order} />
        <Terminal.WaitForText text="Submit" as="submit" />
        <Terminal.Click at={submit} />
        <Terminal.WaitForText text="● running · user" />

        ```sh exec silent
        while [ ! -f at-root ]; do sleep 0.05; done
        ```

        <Repl.Panes.Round text="Saturday market order" as="root" />
        <AssertMatch actual={root.heading} expected={/Round 1(?: · running)?\s+● ACTIVE/} />
        <AssertStringIncludes actual={root.bar} expected="● running" />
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
        <AssertMatch actual={checkoutReceipt.heading} expected={/Round 1(?: · running)?\s*›\s*Checkout\s+● ACTIVE/} />
        <AssertStringIncludes actual={checkoutReceipt.bar} expected="● running" />
        <AssertEquals actual={documentTitles.filter(title => checkoutReceipt.body.includes(title))} expected={["Checkout receipt M-42"]} />
        <AssertStringIncludes actual={checkoutReceipt.body} expected="Two blue mugs at $10.00 each." />
        <AssertStringIncludes actual={checkoutReceipt.body} expected="<Totals />" />
        <AssertStringIncludes actual={checkoutReceipt.body} expected="Charge the customer the order total." />
        <Terminal.Screenshot name="checkout" />

        <File path="release-checkout">enter Totals</File>

        ```sh exec silent
        while [ ! -f at-totals ]; do sleep 0.05; done
        ```

        <Repl.Panes.Round text="Order totals" as="totals" />
        <AssertMatch actual={totals.heading} expected={/Round 1(?: · running)?\s*›\s*Checkout\s*›\s*Totals\s+● ACTIVE/} />
        <AssertStringIncludes actual={totals.bar} expected="● running" />
        <AssertEquals actual={documentTitles.filter(title => totals.body.includes(title))} expected={["Order totals"]} />
        <AssertStringIncludes actual={totals.body} expected="Merchandise subtotal: $20.00" />
        <AssertStringIncludes actual={totals.body} expected="<CalculateTax />" />
        <AssertStringIncludes actual={totals.body} expected="Add the sales tax to the merchandise subtotal." />
        <Terminal.Screenshot name="totals" />

        <File path="release-totals">enter CalculateTax</File>

        ```sh exec silent
        while [ ! -f at-calculate-tax ]; do sleep 0.05; done
        ```

        <Repl.Panes.Round text="Sales tax calculation" as="calculation" />
        <AssertMatch actual={calculation.heading} expected={/Round 1(?: · running)?\s*›\s*Checkout\s*›\s*Totals\s*›\s*CalculateTax\s+● ACTIVE/} />
        <AssertStringIncludes actual={calculation.bar} expected="● running" />
        <AssertEquals actual={documentTitles.filter(title => calculation.body.includes(title))} expected={["Sales tax calculation"]} />
        <AssertStringIncludes actual={calculation.body} expected="Taxable amount: $20.00" />
        <AssertStringIncludes actual={calculation.body} expected="Tax rate: 8%" />
        <Terminal.Screenshot name="calculate-tax" />

        <File path="release-calculate-tax">return sales tax to Totals</File>

        ```sh exec silent
        while [ ! -f at-tax ]; do sleep 0.05; done
        ```

        <Repl.Panes.Round text="Sales tax: $1.60" as="afterTax" />
        <AssertMatch actual={afterTax.heading} expected={/Round 1(?: · running)?\s*›\s*Checkout\s*›\s*Totals\s+● ACTIVE/} />
        <AssertStringIncludes actual={afterTax.bar} expected="● running" />
        <AssertEquals actual={afterTax.body} expected={totals.body.replace("<CalculateTax />", "Sales tax: $1.60")} />
        <Terminal.Screenshot name="tax" />

        <File path="release-tax">return the order total to Checkout</File>

        ```sh exec silent
        while [ ! -f at-total ]; do sleep 0.05; done
        ```

        <Repl.Panes.Round text="Order total: $21.60" as="afterTotals" />
        <AssertMatch actual={afterTotals.heading} expected={/Round 1(?: · running)?\s*›\s*Checkout\s+● ACTIVE/} />
        <AssertStringIncludes actual={afterTotals.bar} expected="● running" />
        <AssertEquals actual={afterTotals.body} expected={checkoutReceipt.body.replace("<Totals />", "Order total: $21.60")} />
        <Terminal.Screenshot name="total" />

        <File path="release-total">return the receipt to the order</File>

        ```sh exec silent
        while [ ! -f at-receipt ]; do sleep 0.05; done
        ```

        <Repl.Panes.Round text="Receipt M-42 · Paid $21.60 for two mugs." as="afterCheckout" />
        <AssertMatch actual={afterCheckout.heading} expected={/Round 1(?: · running)?\s+● ACTIVE/} />
        <AssertStringIncludes actual={afterCheckout.bar} expected="● running" />
        <AssertEquals actual={afterCheckout.body} expected={root.body.replace("<Checkout />", "Receipt M-42 · Paid $21.60 for two mugs.")} />
        <Terminal.Screenshot name="receipt" />

        <File path="release-receipt">enter PickupWindow</File>

        ```sh exec silent
        while [ ! -f at-pickup ]; do sleep 0.05; done
        ```

        <Repl.Panes.Round text="Saturday pickup schedule" as="pickup" />
        <AssertMatch actual={pickup.heading} expected={/Round 1(?: · running)?\s*›\s*PickupWindow\s+● ACTIVE/} />
        <AssertStringIncludes actual={pickup.bar} expected="● running" />
        <AssertEquals actual={documentTitles.filter(title => pickup.body.includes(title))} expected={["Saturday pickup schedule"]} />
        <AssertStringIncludes actual={pickup.body} expected="The morning counter opens at 10 am." />
        <AssertStringIncludes actual={pickup.body} expected="Reserve a one-hour pickup window." />
        <Terminal.Screenshot name="pickup" />

        <File path="release-pickup">return the pickup confirmation</File>

        ```sh exec silent
        while [ ! -f at-confirmation ]; do sleep 0.05; done
        ```

        <Repl.Panes.Round text="Pickup confirmed for Saturday, 10–11 am." as="afterPickup" />
        <AssertMatch actual={afterPickup.heading} expected={/Round 1(?: · running)?\s+● ACTIVE/} />
        <AssertStringIncludes actual={afterPickup.bar} expected="● running" />
        <AssertEquals actual={afterPickup.body} expected={afterCheckout.body.replace("<PickupWindow />", "Pickup confirmed for Saturday, 10–11 am.")} />
        <Terminal.Screenshot name="confirmation" />

        <File path="release-confirmation">complete the order</File>

        <Terminal.WaitForText text="1 ✓" />
        <Repl.Panes.Round text="Pickup confirmed for Saturday, 10–11 am." as="completed" />
        <AssertEquals actual={documentTitles.filter(title => completed.body.includes(title))} expected={["Saturday market order"]} />
        <AssertMatch actual={completed.heading} expected={/Entry 1\s+✓ COMPLETED/} />
        <Let as="rows" value={completed.body.split("\n").map(line => line.replace(/^\s*│?\s*/, "").trimEnd())} />
        <AssertEquals actual={rows.includes("Output")} expected={true} />
        <Let as="source" value={rows.indexOf("Source")} />
        <Let as="output" value={rows.slice(rows.indexOf("Output") + 1, source < 0 ? undefined : source).filter(Boolean)} />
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
        <Terminal.WaitForText text="Submit" as="submit" />
        <Terminal.Click at={submit} />
        <Terminal.WaitForText text="● running · user" />

        <File path="release-root">enter Checkout</File>
        <File path="release-checkout">enter Totals</File>
        <Repl.Panes.Round text="Merchandise subtotal: $20.00" as="totals" />
        <AssertMatch actual={totals.heading} expected={/Round 1(?: · running)?\s*›\s*Checkout\s*›\s*Totals\s+● ACTIVE/} />

        <Terminal.WaitForText text="› Checkout" as="ancestor" />
        <Terminal.Click at={ancestor} />
        <Repl.Panes.Round text="Checkout receipt M-42" as="selected" />
        <AssertEquals actual={documentTitles.filter(title => selected.body.includes(title))} expected={["Checkout receipt M-42"]} />
        <AssertMatch actual={selected.heading} expected={/Round 1(?: · running)?\s*›\s*Checkout\s+● ACTIVE/} />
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
        <AssertStringIncludes actual={pinned.bar} expected="● running" />
        <Terminal.Screenshot name="pinned-checkout" />

        <Terminal.WaitForText text="[live]" as="resume" />
        <Terminal.Click at={resume} />
        <Repl.Panes.Round text="Sales tax calculation" as="resumed" />
        <AssertMatch actual={resumed.heading} expected={/Round 1(?: · running)?\s*›\s*Checkout\s*›\s*Totals\s*›\s*CalculateTax\s+● ACTIVE/} />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>

## Choose the order root in the Entries catalog

<Test name="The catalog root stays pinned until live following resumes" timeout="60s">
  <TempDir>
    <XMD.Build checkout={checkout}>
      <XMD.Repl columns={240} rows={64} include={[checkout + "/" + directory]}>
        <Repl.Focus.Draft />
        <Terminal.Key key="Enter" />
        <Terminal.Type text={order} />
        <Terminal.WaitForText text="Submit" as="submit" />
        <Terminal.Click at={submit} />
        <Terminal.WaitForText text="● running · user" />

        <File path="release-root">enter Checkout</File>
        <File path="release-checkout">enter Totals</File>
        <Repl.Panes.Round text="Merchandise subtotal: $20.00" as="totals" />
        <AssertMatch actual={totals.heading} expected={/Round 1(?: · running)?\s*›\s*Checkout\s*›\s*Totals\s+● ACTIVE/} />

        <Terminal.WaitForText text="› Totals" as="entries" />
        <Terminal.Click at={entries} />
        <Terminal.WaitForText text="entry-1" as="root" />
        <Terminal.Click at={root} />
        <Terminal.WaitForText text="1. [unfinished] entry-1" present={false} />
        <Repl.Panes.Round text="Saturday market order" as="selected" />
        <AssertEquals actual={documentTitles.filter(title => selected.body.includes(title))} expected={["Saturday market order"]} />
        <AssertMatch actual={selected.heading} expected={/Round 1(?: · running)?\s+● ACTIVE/} />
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
        <AssertStringIncludes actual={pinned.bar} expected="● running" />
        <Terminal.Screenshot name="pinned-root" />

        <Terminal.WaitForText text="[live]" as="resume" />
        <Terminal.Click at={resume} />
        <Repl.Panes.Round text="Sales tax calculation" as="resumed" />
        <AssertMatch actual={resumed.heading} expected={/Round 1(?: · running)?\s*›\s*Checkout\s*›\s*Totals\s*›\s*CalculateTax\s+● ACTIVE/} />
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
        <Terminal.WaitForText text="Submit" as="submit" />
        <Terminal.Click at={submit} />
        <Terminal.WaitForText text="● running · user" />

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

        <Repl.Panes.Round text={first} as="prefix" />
        <AssertStringIncludes actual={prefix.heading} expected="Session › Prompt" />
        <AssertStringIncludes actual={prefix.body} expected={question} />
        <AssertEquals actual={prefix.body.indexOf(question) < prefix.body.indexOf(first)} expected={true} />
        <Terminal.Screenshot name="first-delta" />
        <File path="release-2">Working</File>

        ```sh exec silent
        while [ ! -f waiting-3 ]; do sleep 0.05; done
        ```

        <Terminal.WaitForText text="Working" />
        <Repl.Panes.Round text={first} as="activity" />
        <AssertStringIncludes actual={activity.heading} expected="Working" />
        <AssertEquals actual={activity.body} expected={prefix.body} />
        <Terminal.Screenshot name="working" />
        <File path="release-3">second delta</File>

        ```sh exec silent
        while [ ! -f waiting-4 ]; do sleep 0.05; done
        ```

        <Repl.Panes.Round text={second} as="reply" />
        <AssertStringIncludes actual={reply.heading} expected="Session › Prompt" />
        <Let as="lines" value={reply.body.split("\n").map(line => line.replace(/^\s*│?\s*/, "").trimEnd())} />
        <AssertEquals actual={lines[lines.indexOf(first) + 1]?.replace(/▍$/, "")} expected={second} />
        <Terminal.Screenshot name="second-delta" />
        <File path="release-4">settle</File>

        ```sh exec silent
        while [ ! -f returned ]; do sleep 0.05; done
        ```

        <Repl.Panes.Round text={answer} as="returned" />
        <AssertEquals actual={returned.heading} expected={session.heading} />
        <AssertStringIncludes actual={returned.heading} expected="Session" />
        <AssertEquals actual={returned.body} expected={session.body.replace(slot, answer)} />
        <AssertStringIncludes actual={returned.bar} expected="● running" />
        <Terminal.Screenshot name="session-after-return" />
        <File path="finish">finish</File>
        <Terminal.WaitForText text="1 ✓" />
        <File path="requests.json" as="requests" />
        <AssertEquals actual={JSON.parse(requests)} expected={[question]} />
      </XMD.Repl>
    </XMD.Build>
  </TempDir>
</Test>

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
