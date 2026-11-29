# Call-count baseline: Thirty wheel notches in the entry reading, bursts of three, 12 rounds of 368 lines

This document records how much work an exercise asks for: the number of function
calls it makes, by layer. `Profile.Baseline` checks later runs against it.

A shift means the exercise now does more work, or less, than when this was
recorded. It is a reason to look, not a verdict, because a count is not a
duration. Measure the time before deciding whether the change matters. Then fix
it, or run the same exercise with `XMD_PROFILE_UPDATE=1` and review the difference.

A count misses time spent inside one function, garbage collection, WebAssembly and
other native work. An exercise can get slower without any figure here moving.
The other layers row is recorded for context and never fails the comparison.

- Runtime: deno 2.9.7 on darwin arm64
- Measured from: one capture
- Tolerance: 1%

| Measure | Value |
| --- | ---: |
| calls: total | 8,207,516 |
| calls: npm @xterm/headless | 4,795,970 |
| calls: xmd cli | 2,418,367 |
| calls: npm @termless/xtermjs | 711,030 |
| calls: deno runtime | 138,422 |
| calls: effection | 133,620 |
| calls: other layers | 10,107 |

```json
{
  "version": 1,
  "title": "Thirty wheel notches in the entry reading, bursts of three, 12 rounds of 368 lines",
  "runtime": "deno 2.9.7 on darwin arm64",
  "tolerance": 1,
  "units": [],
  "measures": [
    {
      "name": "calls: total",
      "value": 8207516
    },
    {
      "name": "calls: npm @xterm/headless",
      "value": 4795970
    },
    {
      "name": "calls: xmd cli",
      "value": 2418367
    },
    {
      "name": "calls: npm @termless/xtermjs",
      "value": 711030
    },
    {
      "name": "calls: deno runtime",
      "value": 138422
    },
    {
      "name": "calls: effection",
      "value": 133620
    },
    {
      "name": "calls: other layers",
      "value": 10107
    }
  ]
}
```
