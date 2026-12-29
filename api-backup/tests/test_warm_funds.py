"""/api/admin-warm-funds: saves what mfapi.in answers, waits once for all of them."""

import importlib.util
import json
import pathlib
import time

ROOT = pathlib.Path(__file__).resolve().parents[2]
_spec = importlib.util.spec_from_file_location("admin_warm_funds", ROOT / "handlers" / "admin-warm-funds.py")
wf = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(wf)

GOOD = json.dumps({"meta": {"scheme_name": "F"}, "data": [{"date": "24-12-2026", "nav": "12.5"}]}).encode()


def _run(monkeypatch, answers, left):
    """answers = {code: body or None (never answers)}."""
    rows = {}

    def request(method, path, body=None, headers=None, timeout=3.0):
        if "admin_funds_to_save" in path:
            return 200, json.dumps({"codes": list(answers), "left": left}).encode()
        row = json.loads(body)
        rows[row["amfi_code"]] = row["body"]
        return 201, b""

    def start(req, limit_s):
        body = answers[req.full_url.rsplit("/", 1)[1]]

        def wait(seconds):
            if body is None:
                time.sleep(max(0, seconds))
            return body
        return wait

    monkeypatch.setattr(wf, "_supa_http", type("S", (), {"request": staticmethod(request)}))
    monkeypatch.setattr(wf.mf, "_supa_http", wf._supa_http)
    monkeypatch.setattr(wf.mf, "_start_get", start)
    monkeypatch.setattr(wf.mf, "_saved_day", {})
    monkeypatch.setattr(wf, "WAIT_S", 0.3)
    return wf.warm(), rows


def test_saves_good_answers_and_counts_what_is_left(monkeypatch):
    out, rows = _run(monkeypatch, {"100034": GOOD, "119498": GOOD}, 10)
    assert out == {"ok": True, "asked": 2, "saved": 2, "left": 8}
    assert rows["100034"]["data"][0]["nav"] == "12.5"


def test_silent_and_broken_answers_save_nothing_and_share_one_wait(monkeypatch):
    t = time.monotonic()
    out, rows = _run(monkeypatch, {"1": None, "2": None, "3": b"<html>", "4": b'{"data": []}'}, 4)
    assert out["saved"] == 0 and out["left"] == 4 and rows == {}
    assert time.monotonic() - t < 1


def test_the_call_ends_before_the_platform_stops_it():
    limit = json.loads((ROOT / "vercel.json").read_text(encoding="utf-8"))["functions"]["api/*.py"]["maxDuration"]
    assert wf.WAIT_S + 3 * wf.FUNDS_PER_CALL + 5 < limit
