"""Read GitHub Actions evidence into a local JSON file for the triage document."""

import functools
import io
import json
import os
import re
import subprocess
import tempfile
import zipfile
import zlib

MIB = 1024 * 1024
FAILED = {"failure", "timed_out", "startup_failure", "action_required"}
BENCH_LOGS = {"product-specs.log", "example-journeys.log"}


@functools.cache
def gh_api():
    help_text = subprocess.run(
        ["gh", "api", "--help"], capture_output=True, check=True, timeout=10,
    ).stdout
    if b"--allow-escape-sequences" in help_text:
        return ["gh", "api", "--allow-escape-sequences"]
    return ["gh", "api"]


def api(path, limit=3 * MIB):
    with tempfile.TemporaryFile() as payload:
        subprocess.run(
            [*gh_api(), path],
            stdout=payload,
            stderr=subprocess.DEVNULL,
            check=True,
            timeout=30,
        )
        payload.seek(0)
        data = payload.read(limit + 1)
    if len(data) > limit:
        raise ValueError("response exceeds evidence limit")
    return data


def objects(path, field):
    for page in range(1, 11):
        separator = "&" if "?" in path else "?"
        batch = json.loads(api(f"{path}{separator}per_page=100&page={page}"))[field]
        if not isinstance(batch, list) or any(not isinstance(item, dict) for item in batch):
            raise ValueError("malformed listing")
        yield from batch
        if len(batch) < 100:
            return
    raise ValueError("listing exceeds evidence limit")


def bench_evidence(path):
    with zipfile.ZipFile(io.BytesIO(api(path, 48 * MIB))) as archive:
        for name in sorted(BENCH_LOGS):
            matches = [
                member for member in archive.infolist()
                if member.filename in {name, f".bench/{name}"}
            ]
            if len(matches) != 1 or matches[0].file_size > 3 * MIB:
                continue
            with archive.open(matches[0]) as member:
                data = member.read(3 * MIB + 1)
                if len(data) <= 3 * MIB:
                    yield {"member": name, "log": data.decode("utf-8", errors="replace")}
        for member in archive.infolist():
            if not re.fullmatch(
                r"\.xmd/test-artifacts/[A-Za-z0-9.-]+/(?:child|root)-[0-9]+\.case\.json",
                member.filename,
            ) or member.file_size > 16 * 1024:
                continue
            try:
                case = json.loads(archive.read(member))
                name, location, outcome = (case[key] for key in ("name", "location", "outcome"))
                if all(isinstance(value, str) for value in (name, location)) and outcome in {"failed", "passed"}:
                    yield {"member": member.filename, "name": name, "location": location, "outcome": outcome}
            except (ValueError, KeyError, TypeError):
                continue


def collect(repo, source):
    run, selected, sha, first = (source[key] for key in ("run", "attempt", "sha", "first"))
    prefix = f"repos/{repo}/actions"
    run_url = f"https://github.com/{repo}/actions/runs/{run}"
    gaps = []
    jobs = []
    budget = 24 * MIB
    try:
        latest = json.loads(api(f"{prefix}/runs/{run}"))
        if latest["id"] != run or latest["head_sha"] != sha or type(latest["run_attempt"]) is not int:
            raise ValueError("run identity mismatch")
        last = max(latest["run_attempt"], selected)
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError):
        last = selected
        gaps.append("Could not check for newer attempts of this CI run.")

    attempts = sorted({selected, first, *range(max(1, selected - 4), min(last, selected + 4) + 1)})
    if len(attempts) < last:
        gaps.append("Some attempts fall outside the evidence collection window.")

    all_jobs = None
    for attempt in attempts:
        try:
            batch = list(objects(f"{prefix}/runs/{run}/attempts/{attempt}/jobs", "jobs"))
        except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError):
            if all_jobs is None:
                try:
                    all_jobs = list(objects(f"{prefix}/runs/{run}/jobs?filter=all", "jobs"))
                except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError):
                    all_jobs = []
            batch = [job for job in all_jobs if job.get("run_attempt") == attempt]
            if not batch:
                gaps.append(f"Job listing unavailable for attempt {attempt}.")
                continue
        if not batch:
            gaps.append(f"No jobs returned for attempt {attempt}.")
        for job in batch:
            if (job.get("run_id"), job.get("run_attempt"), job.get("head_sha")) != (run, attempt, sha):
                gaps.append(f"Job identity did not match attempt {attempt}.")
                continue
            if type(job.get("id")) is not int or job["id"] < 1 or not isinstance(job.get("name"), str):
                gaps.append(f"Malformed job identity in attempt {attempt}.")
                continue
            jobs.append(job)

    failing = {job["name"] for job in jobs if job.get("conclusion") in FAILED}
    relevant = [job for job in jobs if job["name"] in failing]
    by_artifact = {}
    try:
        for artifact in objects(f"{prefix}/runs/{run}/artifacts", "artifacts"):
            if (
                isinstance(artifact.get("name"), str)
                and type(artifact.get("id")) is int
                and artifact["id"] > 0
                and artifact.get("expired") is False
            ):
                by_artifact.setdefault(artifact["name"], []).append(artifact["id"])
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError):
        gaps.append("Could not read the complete list of run artifacts.")

    relevant.sort(key=lambda job: (job["run_attempt"] != selected, job["run_attempt"] != first))
    for job in relevant:
        job_id = job["id"]
        job_url = f"{run_url}/job/{job_id}"
        if job["name"] == "green":
            continue
        try:
            data = api(f"{prefix}/jobs/{job_id}/logs", min(budget, 3 * MIB))
            budget -= len(data)
            job["log"] = data.decode("utf-8", errors="replace")
        except (OSError, subprocess.SubprocessError, ValueError):
            gaps.append(f"Log unavailable or over the evidence limit for [job {job_id}]({job_url}).")

        host = re.fullmatch(r"REPL bench \(([a-z0-9-]+)\)", job["name"])
        if not host:
            continue
        name = f"repl-bench-{host[1]}-attempt-{job['run_attempt']}"
        ids = by_artifact.get(name, [])
        job["bench"] = []
        if len(ids) == 1 and budget:
            artifact_id = ids[0]
            try:
                for item in bench_evidence(f"{prefix}/artifacts/{artifact_id}/zip"):
                    size = len(json.dumps(item))
                    if size > budget:
                        break
                    budget -= size
                    job["bench"].append({"id": artifact_id, **item})
            except (OSError, subprocess.SubprocessError, ValueError, RuntimeError,
                    NotImplementedError, zipfile.BadZipFile, zlib.error):
                pass
        if not job["bench"]:
            gaps.append(f"Bench logs and case manifests unavailable for [job {job_id}]({job_url}).")

    return {"repo": repo, "source": source, "jobs": relevant, "gaps": gaps}


def main():
    repo = os.environ["GITHUB_REPOSITORY"]
    source = json.loads(os.environ["SOURCE"])
    if not re.fullmatch(r"[\w.-]+/[\w.-]+", repo, re.ASCII):
        raise ValueError("invalid repository")
    if any(type(source[key]) is not int or source[key] < 1 for key in ("run", "attempt", "first", "incident")):
        raise ValueError("invalid source identity")
    if not re.fullmatch(r"[0-9a-f]{40}", source["sha"]) or source["first"] > source["attempt"]:
        raise ValueError("invalid source revision or attempt")
    print(json.dumps(collect(repo, source)))


if __name__ == "__main__":
    main()
