# Call-count baseline: Thirty arrow keys in the draft, window initially still, 120 lines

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
| calls: total | 13,941,357 |
| calls: npm @xterm/headless | 8,141,336 |
| calls: xmd cli | 2,987,785 |
| calls: npm @termless/xtermjs | 1,460,700 |
| calls: effection | 878,935 |
| calls: deno runtime | 205,966 |
| calls: effectionx | 108,466 |
| calls: xmd core | 95,211 |
| calls: npm @secretlint/core | 30,120 |
| calls: xmd durable-streams | 14,040 |
| calls: other layers | 18,798 |

```json
{
  "version": 1,
  "title": "Thirty arrow keys in the draft, window initially still, 120 lines",
  "runtime": "deno 2.9.7 on darwin arm64",
  "tolerance": 1,
  "units": [],
  "measures": [
    {
      "name": "calls: total",
      "value": 13941357
    },
    {
      "name": "calls: npm @xterm/headless",
      "value": 8141336
    },
    {
      "name": "calls: xmd cli",
      "value": 2987785
    },
    {
      "name": "calls: npm @termless/xtermjs",
      "value": 1460700
    },
    {
      "name": "calls: effection",
      "value": 878935
    },
    {
      "name": "calls: deno runtime",
      "value": 205966
    },
    {
      "name": "calls: effectionx",
      "value": 108466
    },
    {
      "name": "calls: xmd core",
      "value": 95211
    },
    {
      "name": "calls: npm @secretlint/core",
      "value": 30120
    },
    {
      "name": "calls: xmd durable-streams",
      "value": 14040
    },
    {
      "name": "calls: other layers",
      "value": 18798
    }
  ]
}
```
