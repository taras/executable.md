# Call-count baseline: Thirty wheel notches in the entry reading, spaced, 12 rounds of 32 lines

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
| calls: total | 21,340,979 |
| calls: npm @xterm/headless | 14,498,786 |
| calls: xmd cli | 4,121,052 |
| calls: npm @termless/xtermjs | 2,111,190 |
| calls: effection | 290,370 |
| calls: deno runtime | 262,864 |
| calls: npm @xterm/addon-unicode11 | 45,390 |
| calls: other layers | 11,327 |

```json
{
  "version": 1,
  "title": "Thirty wheel notches in the entry reading, spaced, 12 rounds of 32 lines",
  "runtime": "deno 2.9.7 on darwin arm64",
  "tolerance": 1,
  "units": [],
  "measures": [
    {
      "name": "calls: total",
      "value": 21340979
    },
    {
      "name": "calls: npm @xterm/headless",
      "value": 14498786
    },
    {
      "name": "calls: xmd cli",
      "value": 4121052
    },
    {
      "name": "calls: npm @termless/xtermjs",
      "value": 2111190
    },
    {
      "name": "calls: effection",
      "value": 290370
    },
    {
      "name": "calls: deno runtime",
      "value": 262864
    },
    {
      "name": "calls: npm @xterm/addon-unicode11",
      "value": 45390
    },
    {
      "name": "calls: other layers",
      "value": 11327
    }
  ]
}
```
