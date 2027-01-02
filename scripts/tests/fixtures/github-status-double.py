"""A scripted `gh api --include` and `sleep` for the runtime acceptance helper.

Invoked as `github-status-double.py gh api --include <path>` or
`github-status-double.py sleep <seconds>`. The scenario file names one list of
responses per path; each call takes the next one and the last repeats. Every
call is appended to the trace. `sleep` advances a virtual clock instead of
waiting, and each response's `Date` header and any row's `age` are read
against that clock unless the response fixes its `date_at`.
"""
import email.utils
import json
import os
import sys
import time
from datetime import datetime, timezone

scenario_path = os.environ["GH_DOUBLE"]
with open(scenario_path) as source:
    scenario = json.load(source)
state_path = scenario_path + ".state"
try:
    with open(state_path) as source:
        state = json.load(source)
except FileNotFoundError:
    state = {"clock": scenario["clock"], "calls": {}}


def trace(line):
    with open(os.environ["GH_TRACE"], "a") as out:
        out.write(line + "\n")


def save():
    with open(state_path, "w") as out:
        json.dump(state, out)


command = sys.argv[1]
if command == "sleep":
    seconds = float(sys.argv[2])
    state["clock"] += seconds
    trace(f"sleep {sys.argv[2]}")
    save()
    sys.exit(0)

assert sys.argv[2:4] == ["api", "--include"] and len(sys.argv) == 5, sys.argv
path = sys.argv[4]
trace(f"GET {path}")
responses = scenario["routes"].get(path)
if responses is None and path == "rate_limit":
    responses = [{"body": {"resources": {"core": {"limit": 5000, "remaining": 4990}}}}]
if responses is None:
    print(f"unexpected request {path}", file=sys.stderr)
    sys.exit(1)
index = state["calls"].get(path, 0)
state["calls"][path] = index + 1
save()
response = responses[min(index, len(responses) - 1)]
if response.get("stall"):
    time.sleep(response["stall"])
clock = state["clock"]


def stamp(row):
    if not isinstance(row, dict) or "age" not in row:
        return row
    row = dict(row)
    created = datetime.fromtimestamp(clock - row.pop("age"), timezone.utc)
    row["created_at"] = created.strftime("%Y-%m-%dT%H:%M:%SZ")
    row["context"] = row["context"].replace("{hour}", created.strftime("%Y%m%d%H"))
    return row


body = response.get("body")
if isinstance(body, list):
    body = [stamp(row) for row in body]
status = response.get("status", 200)
headers = {
    "Date": email.utils.formatdate(response.get("date_at", clock), usegmt=True),
    "X-Ratelimit-Limit": "5000",
    "X-Ratelimit-Remaining": "4990",
    "Content-Type": "application/json; charset=utf-8",
}
for name, value in response.get("headers", {}).items():
    if value is None:
        headers.pop(name, None)
    else:
        headers[name] = value
text = response["raw"] if "raw" in response else json.dumps(body)
lines = [f"HTTP/2.0 {status} {'OK' if status == 200 else 'Error'}"]
lines += [f"{name}: {value}" for name, value in headers.items()]
sys.stdout.write("\r\n".join(lines) + "\r\n\r\n" + text)
sys.exit(0 if status == 200 else 1)
