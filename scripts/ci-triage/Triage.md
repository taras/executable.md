---
title: Triage main CI
required: [repo, run, attempt, sha, incident, first]
props:
  repo: { type: string, pattern: "^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$" }
  run: { type: integer, minimum: 1 }
  attempt: { type: integer, minimum: 1 }
  sha: { type: string, pattern: "^[0-9a-f]{40}$" }
  incident: { type: integer, minimum: 1 }
  first: { type: integer, minimum: 1, description: Earlier failed attempt when reporting a recovery }
  model: { type: string, default: gpt-6-luna, pattern: "^[a-zA-Z0-9][a-zA-Z0-9.-]{0,79}$" }
  effort: { type: string, enum: [none, low, medium, high, xhigh, max], default: low }
---

# Triage main CI

Main Health supplies the run and attempt it selected after reconciling the
incident. Run from the checkout root with `gh` authenticated for Actions reads.
Keep the journal and report in separate files. The journal records source
identity and progress, and the report carries evidence citations.

```sh
bun --no-install --no-env-file packages/cli/src/bun.ts run --include scripts/ci-triage/components --raw --journal triage.jsonl scripts/ci-triage/Triage.md --props-repo owner/repo --props-run 42 --props-attempt 2 --props-sha 0123456789abcdef0123456789abcdef01234567 --props-incident 7 --props-first 1 > report.md
```

```js eval
const source = {
  run: props.run,
  attempt: props.attempt,
  sha: props.sha,
  incident: props.incident,
  first: props.first,
};
if (
  source.first > source.attempt ||
  ![source.run, source.attempt, source.incident, source.first].every(Number.isSafeInteger)
) {
  throw new Error("Invalid CI source identity.");
}
const triageStarted = { repo: props.repo, ...source };
```

<Output>
  <Collect source={source} repo={props.repo} model={props.model} effort={props.effort} />
</Output>
