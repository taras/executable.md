---
title: Triage main CI
required: [evidence]
props:
  evidence: { type: string, description: Path to the JSON evidence collected for the selected CI attempt }
---

# Triage main CI

Main Health reconciles its incident before running this document. The collected
evidence names the authoritative run and attempt, the incident, and any
observations from other attempts of the same run and commit.

```sh
xmd run --include scripts/ci-triage/components --journal triage.jsonl scripts/ci-triage/Triage.md --props-evidence .ci-triage/evidence.json
```

<File path={props.evidence} as="raw" />

```js eval
const evidence = JSON.parse(raw);
```

<Analyze source={evidence.source} repo={evidence.repo} jobs={evidence.jobs} gaps={evidence.gaps} as="report" />

<Output>
  {report}
</Output>
