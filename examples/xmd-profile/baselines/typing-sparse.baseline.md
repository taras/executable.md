# Call-count baseline: Thirty keystrokes in the composer, sparse screen, 2 rounds of 32 lines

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
| calls: total | 20,677,035 |
| calls: npm @xterm/headless | 14,341,710 |
| calls: xmd cli | 2,389,442 |
| calls: npm @termless/xtermjs | 2,103,225 |
| calls: effection | 1,231,146 |
| calls: deno runtime | 208,696 |
| calls: effectionx | 181,485 |
| calls: xmd core | 132,896 |
| calls: npm @secretlint/core | 45,180 |
| calls: xmd durable-streams | 21,060 |
| calls: other layers | 22,195 |

```json
{
  "version": 1,
  "title": "Thirty keystrokes in the composer, sparse screen, 2 rounds of 32 lines",
  "runtime": "deno 2.9.7 on darwin arm64",
  "tolerance": 1,
  "units": [],
  "measures": [
    {
      "name": "calls: total",
      "value": 20677035
    },
    {
      "name": "calls: npm @xterm/headless",
      "value": 14341710
    },
    {
      "name": "calls: xmd cli",
      "value": 2389442
    },
    {
      "name": "calls: npm @termless/xtermjs",
      "value": 2103225
    },
    {
      "name": "calls: effection",
      "value": 1231146
    },
    {
      "name": "calls: deno runtime",
      "value": 208696
    },
    {
      "name": "calls: effectionx",
      "value": 181485
    },
    {
      "name": "calls: xmd core",
      "value": 132896
    },
    {
      "name": "calls: npm @secretlint/core",
      "value": 45180
    },
    {
      "name": "calls: xmd durable-streams",
      "value": 21060
    },
    {
      "name": "calls: other layers",
      "value": 22195
    }
  ]
}
```
