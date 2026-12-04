"""Track daily CI failure/recovery in one open GitHub issue."""

import json
import os
import re
import sys
from datetime import datetime, timezone
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

TITLE = "[CI Daily Failure] sgstory daily full"
API = "https://api.github.com"


class NoRedirect(HTTPRedirectHandler):
    # Do not forward the authorization header to a redirect target.
    def redirect_request(self, *args, **kwargs):
        return None


def report(env, opener, now):
    event = env["GITHUB_EVENT_NAME"]
    result = env["DAILY_RESULT"]
    if event == "workflow_dispatch":
        if env.get("REPORT_ISSUE") != "true" or result == "success":
            return
    elif event != "schedule":
        return
    if result not in {"success", "failure", "cancelled", "skipped"}:
        raise ValueError("Unexpected daily-full result")

    repo = env["GITHUB_REPOSITORY"]
    run_id = env["GITHUB_RUN_ID"]
    sha = env["GITHUB_SHA"]
    if (
        not re.fullmatch(r"[A-Za-z0-9-]+/[A-Za-z0-9_.-]+", repo)
        or repo.split("/")[1] in {".", ".."}
        or not re.fullmatch(r"[0-9]+", run_id)
        or not re.fullmatch(r"[0-9a-fA-F]{40}", sha)
    ):
        raise ValueError("Invalid GitHub run context")

    issues = f"{API}/repos/{repo}/issues"
    headers = {
        "Authorization": "Bearer " + env["GITHUB_TOKEN"],
        "Accept": "application/vnd.github+json",
        "Content-Type": "application/json",
        "User-Agent": "sgstory-daily-full",
        "X-GitHub-Api-Version": "2022-11-28",
    }

    def request(method, suffix="", payload=None):
        data = None if payload is None else json.dumps(payload).encode("utf-8")
        req = Request(issues + suffix, data=data, headers=headers, method=method)
        with opener.open(req, timeout=15) as response:
            return json.load(response) if method == "GET" else None

    number = None
    page = 1
    while True:
        rows = request("GET", f"?state=open&sort=created&direction=asc&per_page=100&page={page}")
        if not isinstance(rows, list):
            raise ValueError("Expected a list of open issues")
        for issue in rows:
            if issue["title"] == TITLE and "pull_request" not in issue:
                number = issue["number"]
                if type(number) is not int or number < 1:
                    raise ValueError("Invalid tracking issue number")
                break
        if number is not None or len(rows) < 100:
            break
        page += 1

    if result == "success" and number is None:
        return
    utc = now.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")
    run_url = f"https://github.com/{repo}/actions/runs/{run_id}"
    details = f"\n\n- Run: {run_url}\n- Commit: `{sha}`"
    if result == "success":
        request("POST", f"/{number}/comments", {
            "body": f"Recovered: `daily-full` succeeded at {utc}." + details,
        })
        request("PATCH", f"/{number}", {"state": "closed", "state_reason": "completed"})
    else:
        body = f"`daily-full` result: `{result}` at {utc}." + details + "\n\nSee the Actions run logs for diagnostics."
        if number is None:
            request("POST", payload={"title": TITLE, "body": body})
        else:
            request("POST", f"/{number}/comments", {"body": body})


def main():
    try:
        report(os.environ, build_opener(ProxyHandler({}), NoRedirect()), datetime.now(timezone.utc))
    except HTTPError as error:
        print(f"Daily failure reporter: GitHub API returned HTTP {error.code}.", file=sys.stderr)
        return 1
    except Exception:
        # Never emit request headers, response bodies, or environment values.
        print("Daily failure reporter: unable to update the tracking issue.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
