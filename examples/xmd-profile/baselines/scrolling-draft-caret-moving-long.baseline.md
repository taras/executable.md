# Call-count baseline: Thirty arrow keys in the draft, window moved by warm-up, 368 lines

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
| calls: total | 24,398,991 |
| calls: npm @xterm/headless | 15,067,461 |
| calls: xmd cli | 5,060,446 |
| calls: npm @termless/xtermjs | 2,185,110 |
| calls: deno runtime | 922,958 |
| calls: effection | 891,570 |
| calls: effectionx | 109,649 |
| calls: xmd core | 95,281 |
| calls: npm @secretlint/core | 30,120 |
| calls: other layers | 36,396 |

```json
{
  "version": 1,
  "title": "Thirty arrow keys in the draft, window moved by warm-up, 368 lines",
  "runtime": "deno 2.9.7 on darwin arm64",
  "tolerance": 1,
  "units": [],
  "measures": [
    {
      "name": "calls: total",
      "value": 24398991
    },
    {
      "name": "calls: npm @xterm/headless",
      "value": 15067461
    },
    {
      "name": "calls: xmd cli",
      "value": 5060446
    },
    {
      "name": "calls: npm @termless/xtermjs",
      "value": 2185110
    },
    {
      "name": "calls: deno runtime",
      "value": 922958
    },
    {
      "name": "calls: effection",
      "value": 891570
    },
    {
      "name": "calls: effectionx",
      "value": 109649
    },
    {
      "name": "calls: xmd core",
      "value": 95281
    },
    {
      "name": "calls: npm @secretlint/core",
      "value": 30120
    },
    {
      "name": "calls: other layers",
      "value": 36396
    }
  ]
}
```
