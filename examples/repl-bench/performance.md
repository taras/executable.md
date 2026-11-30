# Improving REPL performance

Use this guide when choosing a REPL optimization and checking its effect on the person using the terminal.

1. **Time the action from input to visible result.** If scrolling slows down as history grows, measure how long it takes the new rows to appear after a wheel tick. Compare short and long histories at the same viewport size.

2. **Run the same benchmark on both commits, then swap the order.** Keep the workload and viewport fixed. Record the commit IDs, median and p95 for each run. If the runs disagree about which commit is faster, report the result as inconclusive. [ReplBench typing latency guide](README.md#compare-mounted-typing-latency)

3. **Report what changed in both calls and time.** If typing triggers fewer calls but the timing runs disagree, say “Typing triggered fewer calls. The timing runs showed no consistent speedup.”

4. **Measure the base commit before updating a saved count.** Compare the base with the saved count to see how much it has drifted. Then compare the branch with the base to see what the PR changed. [XMD Profile guide](../xmd-profile/README.md)

5. **Count the whole list. Build only the visible rows.** Use the underlying data to find the next item, even when it is offscreen. Test both edges of the viewport: moving focus past an edge should reveal the next item, and activating it should select that item.
