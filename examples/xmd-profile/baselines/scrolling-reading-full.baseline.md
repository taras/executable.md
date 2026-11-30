# Call-count baseline: Thirty wheel notches in the entry reading, bursts of three, 12 rounds of 32 lines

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
| calls: total | 8,095,996 |
| calls: npm @xterm/headless | 4,864,975 |
| calls: xmd cli | 2,220,742 |
| calls: npm @termless/xtermjs | 703,730 |
| calls: deno runtime | 138,692 |
| calls: effection | 133,750 |
| calls: npm @xterm/addon-unicode11 | 26,700 |
| calls: other layers | 7,407 |

```json
{
  "version": 1,
  "title": "Thirty wheel notches in the entry reading, bursts of three, 12 rounds of 32 lines",
  "runtime": "deno 2.9.7 on darwin arm64",
  "tolerance": 1,
  "units": [],
  "measures": [
    {
      "name": "calls: total",
      "value": 8095996
    },
    {
      "name": "calls: npm @xterm/headless",
      "value": 4864975
    },
    {
      "name": "calls: xmd cli",
      "value": 2220742
    },
    {
      "name": "calls: npm @termless/xtermjs",
      "value": 703730
    },
    {
      "name": "calls: deno runtime",
      "value": 138692
    },
    {
      "name": "calls: effection",
      "value": 133750
    },
    {
      "name": "calls: npm @xterm/addon-unicode11",
      "value": 26700
    },
    {
      "name": "calls: other layers",
      "value": 7407
    }
  ]
}
```
