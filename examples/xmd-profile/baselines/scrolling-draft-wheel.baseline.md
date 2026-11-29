# Call-count baseline: Draft wheel bursts, 120 lines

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
| calls: total | 7,203,112 |
| calls: npm @xterm/headless | 5,031,524 |
| calls: xmd cli | 1,204,572 |
| calls: npm @termless/xtermjs | 728,360 |
| calls: deno runtime | 136,099 |
| calls: effection | 92,900 |
| calls: other layers | 9,657 |

```json
{
  "version": 1,
  "title": "Draft wheel bursts, 120 lines",
  "runtime": "deno 2.9.7 on darwin arm64",
  "tolerance": 1,
  "units": [],
  "measures": [
    {
      "name": "calls: total",
      "value": 7203112
    },
    {
      "name": "calls: npm @xterm/headless",
      "value": 5031524
    },
    {
      "name": "calls: xmd cli",
      "value": 1204572
    },
    {
      "name": "calls: npm @termless/xtermjs",
      "value": 728360
    },
    {
      "name": "calls: deno runtime",
      "value": 136099
    },
    {
      "name": "calls: effection",
      "value": 92900
    },
    {
      "name": "calls: other layers",
      "value": 9657
    }
  ]
}
```
