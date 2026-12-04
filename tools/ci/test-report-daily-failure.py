"""Run offline: python3 -I -B tools/ci/test-report-daily-failure.py"""

import io
import json
import runpy
import unittest
from datetime import datetime, timezone
from pathlib import Path

report = runpy.run_path(str(Path(__file__).with_name("report-daily-failure.py")))["report"]
TITLE = "[CI Daily Failure] sgstory daily full"
API_ISSUES = "https://api.github.com/repos/sagitrs/sgstory/issues"
RUN_URL = "https://github.com/sagitrs/sgstory/actions/runs/12345"
SHA = "ba32835848e77fd350ce110603ed634644950a70"
ISSUE = {"number": 7, "title": TITLE}
NOW = datetime(2026, 12, 4, 12, 10, 3, tzinfo=timezone.utc)
UTC = "2026-12-04T12:10:03Z"


def listing(page):
    return f"?state=open&sort=created&direction=asc&per_page=100&page={page}"


class FakeOpener:
    def __init__(self, *pages):
        self.pages = iter(pages)
        self.calls = []

    def open(self, request, *, timeout):
        assert request.full_url.startswith(API_ISSUES)
        assert request.get_header("Authorization") == "Bearer mock-token"
        assert timeout == 15
        method = request.get_method()
        body = None if request.data is None else json.loads(request.data)
        self.calls.append((method, request.full_url[len(API_ISSUES):], body))
        return io.BytesIO(json.dumps(next(self.pages) if method == "GET" else {}).encode())


class ReporterTests(unittest.TestCase):
    def run_report(self, opener, result, event="schedule", opt_in="false"):
        report({
            "GITHUB_TOKEN": "mock-token",
            "GITHUB_REPOSITORY": "sagitrs/sgstory",
            "GITHUB_RUN_ID": "12345",
            "GITHUB_SHA": SHA,
            "GITHUB_EVENT_NAME": event,
            "DAILY_RESULT": result,
            "REPORT_ISSUE": opt_in,
        }, opener, NOW)

    def check_body(self, body, result):
        for expected in (RUN_URL, SHA, UTC, "daily-full", result):
            self.assertIn(expected, body)
        self.assertNotIn("mock-token", body)

    def test_failure_creates_one_issue_even_with_near_match_or_pull_request(self):
        opener = FakeOpener([
            {"number": 1, "title": TITLE + " (old)"},
            {"number": 2, "title": TITLE, "pull_request": {}},
        ])
        self.run_report(opener, "failure")
        self.assertEqual([(m, p) for m, p, _ in opener.calls], [("GET", listing(1)), ("POST", "")])
        payload = opener.calls[-1][2]
        self.assertEqual(payload["title"], TITLE)
        self.check_body(payload["body"], "failure")
        self.assertIn("Actions run logs", payload["body"])

    def test_failure_comments_once_on_exact_match_on_later_page(self):
        for result in ("failure", "cancelled", "skipped"):
            with self.subTest(result=result):
                decoys = [{"number": i, "title": f"Issue {i}"} for i in range(10, 110)]
                opener = FakeOpener(decoys, [ISSUE])
                self.run_report(opener, result)
                self.assertEqual([(m, p) for m, p, _ in opener.calls], [
                    ("GET", listing(1)), ("GET", listing(2)), ("POST", "/7/comments"),
                ])
                self.check_body(opener.calls[-1][2]["body"], result)

    def test_scheduled_success_comments_then_closes_as_completed(self):
        opener = FakeOpener([ISSUE])
        self.run_report(opener, "success")
        self.assertEqual([(m, p) for m, p, _ in opener.calls], [
            ("GET", listing(1)), ("POST", "/7/comments"), ("PATCH", "/7"),
        ])
        self.check_body(opener.calls[1][2]["body"], "succeeded")
        self.assertEqual(opener.calls[2][2], {"state": "closed", "state_reason": "completed"})

    def test_scheduled_success_with_no_open_issue_does_not_write(self):
        opener = FakeOpener([])
        self.run_report(opener, "success")
        self.assertEqual(opener.calls, [("GET", listing(1), None)])

    def test_manual_opt_in_success_with_open_issue_does_not_write(self):
        opener = FakeOpener([ISSUE])
        self.run_report(opener, "success", "workflow_dispatch", "true")
        self.assertEqual(opener.calls, [])

    def test_manual_failure_reports_only_with_opt_in(self):
        opener = FakeOpener([ISSUE])
        self.run_report(opener, "failure", "workflow_dispatch", "false")
        self.assertEqual(opener.calls, [])
        self.run_report(opener, "failure", "workflow_dispatch", "true")
        self.assertEqual([(m, p) for m, p, _ in opener.calls], [("GET", listing(1)), ("POST", "/7/comments")])
        self.check_body(opener.calls[-1][2]["body"], "failure")


if __name__ == "__main__":
    unittest.main()
