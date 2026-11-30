# Improving REPL performance

Use this guide when choosing a REPL optimization and checking its effect on the person using the terminal.

1. **Time the action from input to visible result.** If scrolling slows down
   as history grows, measure how long it takes the new rows to appear after
   a wheel tick. Compare short and long histories at the same viewport size.
   [ReplBench typing latency guide](README.md#compare-mounted-typing-latency)

2. Follow [Evaluate a REPL performance change](../xmd-profile/README.md#evaluate-a-repl-performance-change)
   to compare revisions. If timing runs disagree about which commit is faster,
   report the result as inconclusive. For example, “Typing triggered fewer
   calls. The timing runs showed no consistent speedup.”
   The [paired typing comparison](README.md#compare-mounted-typing-latency)
   measures baseline, candidate, candidate, baseline, so each report shows
   both orders.

3. **Count the whole list. Build only the visible rows.** Use the underlying data to find the next item, even when it is offscreen. Test both edges of the viewport: moving focus past an edge should reveal the next item, and activating it should select that item.

4. **Set the saved counts beside both revisions.** Run
   [Compare a baseline with base and candidate counts](../xmd-profile/README.md#compare-a-baseline-with-base-and-candidate-counts)
   on fresh captures from each revision. It shows the saved, base and
   candidate value of every measure and writes nothing.
