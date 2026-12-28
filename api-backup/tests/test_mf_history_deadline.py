"""/api/mf-history: one total time limit on mfapi.in, and no kept failures.

urlopen(timeout=10) limits each network step, not the call. On 26 Dec 2026
mfapi.in sent its answers slowly and the route ran 17-31 s with status 200,
long after the browser had given up at 7 s.
"""

import importlib.util
import json
import pathlib
import re
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[2]
_spec = importlib.util.spec_from_file_location("mf_history_handler", ROOT / "handlers" / "mf-history.py")
mf = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(mf)

BODY = json.dumps({"meta": {"scheme_name": "F"},
                   "data": [{"date": "24-12-2026", "nav": "12.5"}]}).encode()


@pytest.fixture
def upstream(monkeypatch):
    """A local mfapi.in that sends its body in 10 pieces, `gap` seconds apart."""
    conf = {"gap": 0.0}

    class H(BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200)
            self.send_header("Content-Length", str(len(BODY)))
            self.end_headers()
            step = len(BODY) // 10 + 1
            try:
                for i in range(0, len(BODY), step):
                    self.wfile.write(BODY[i:i + step])
                    self.wfile.flush()
                    time.sleep(conf["gap"])
            except OSError:
                pass

        def log_message(self, *a):
            pass

    srv = ThreadingHTTPServer(("127.0.0.1", 0), H)
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    real = mf.urllib.request.Request
    monkeypatch.setenv("no_proxy", "*")
    monkeypatch.setattr(mf.urllib.request, "Request",
                        lambda url, headers=None: real(f"http://127.0.0.1:{srv.server_port}/x", headers=headers or {}))
    yield conf
    srv.shutdown()


def _reply(code="118718"):
    h = object.__new__(mf.handler)
    h.path = f"/api/mf-history?code={code}&tf=1Y"
    out = {"headers": {}, "body": b""}
    h.send_response = lambda c, *a: out.__setitem__("status", c)
    h.send_header = lambda k, v: out["headers"].__setitem__(k, v)
    h.end_headers = lambda: None
    h.wfile = type("W", (), {"write": lambda self, b: out.__setitem__("body", b)})()
    h.do_GET()
    return out


def test_trickling_answer_stops_at_the_total_limit(upstream, monkeypatch):
    upstream["gap"] = 0.2                       # every piece well inside the limit, 2 s in all
    monkeypatch.setattr(mf, "MFAPI_DEADLINE_S", 0.6)
    t = time.monotonic()
    out = _reply()
    assert time.monotonic() - t < 1.5
    assert out["status"] == 502
    assert json.loads(out["body"])["error"] == "mfapi_unreachable"
    assert out["headers"]["Cache-Control"] == "no-store"


def test_good_answer_is_kept_by_the_cdn(upstream):
    out = _reply()
    assert out["status"] == 200
    assert json.loads(out["body"])["latest_nav_paise"] == 1250
    assert "s-maxage=3600" in out["headers"]["Cache-Control"]


def test_bad_code_is_not_kept():
    out = _reply("abc")
    assert out["status"] == 400 and out["headers"]["Cache-Control"] == "no-store"


def test_limit_is_below_the_browser_limit():
    js = (ROOT / "js" / "data" / "marketData.js").read_text(encoding="utf-8")
    browser_s = int(re.search(r"const FETCH_TIMEOUT_MS = ([\d_]+);", js).group(1).replace("_", "")) / 1000
    assert mf.MFAPI_DEADLINE_S + 1 <= browser_s


# The saved copy: past NAVs never change, so an earlier answer is served while
# mfapi.in is slow, marked stale.
def _store(monkeypatch, rows):
    """A made-up mf_nav_history table: rows = {code: body}."""
    calls = []

    def request(method, path, body=None, headers=None, timeout=3.0):
        calls.append(method)
        if method == "POST":
            row = json.loads(body)
            rows[row["amfi_code"]] = row["body"]
            return 201, b""
        code = re.search(r"amfi_code=eq\.(\d+)", path).group(1)
        return 200, json.dumps([{"body": rows[code]}] if code in rows else []).encode()
    monkeypatch.setattr(mf._supa_http, "request", request)
    monkeypatch.setattr(mf, "_saved_day", {})
    return calls


def test_good_answer_is_saved_once_a_day_and_not_marked_stale(upstream, monkeypatch):
    rows = {}
    calls = _store(monkeypatch, rows)
    assert "stale" not in json.loads(_reply()["body"])
    _reply()
    assert calls == ["POST"]
    assert rows["118718"]["data"][0]["nav"] == "12.5" and "stale" not in rows["118718"]


def test_slow_source_serves_the_saved_copy(upstream, monkeypatch):
    calls = _store(monkeypatch, {"118718": {"scheme_name": "F", "scheme_category": "", "fund_house": "",
                                            "data": [{"date": "23-12-2026", "nav": "11"}]}})
    upstream["gap"] = 0.3
    monkeypatch.setattr(mf, "SAVED_AFTER_S", 0.2)
    t = time.monotonic()
    out = _reply()
    d = json.loads(out["body"])
    assert time.monotonic() - t < 1
    assert out["status"] == 200 and d["stale"] is True and d["latest_nav_paise"] == 1100
    assert "s-maxage=300," in out["headers"]["Cache-Control"]
    assert calls == ["GET"]            # an old copy is never written back as new


def test_no_copy_still_waits_for_a_late_answer(upstream, monkeypatch):
    _store(monkeypatch, {})
    upstream["gap"] = 0.05             # about 0.5 s in all
    monkeypatch.setattr(mf, "SAVED_AFTER_S", 0.1)
    out = _reply()
    assert out["status"] == 200 and "stale" not in json.loads(out["body"])


def test_store_down_changes_nothing(upstream, monkeypatch):
    def boom(*a, **k):
        raise OSError("down")
    monkeypatch.setattr(mf._supa_http, "request", boom)
    assert _reply()["status"] == 200


def test_a_nav_keeps_its_four_decimals():
    """11.2349 to 11.2451 is +0.09%; in whole paise it read +0.18%."""
    rows = [{"date": "24-12-2026", "nav": "11.24510"}, {"date": "23-12-2026", "nav": "11.2349"},
            {"date": "22-12-2026", "nav": "N.A."}, {"date": "21-12-2026", "nav": "0.0000"}]
    ohlc, _, latest = mf.build_ohlc(rows, "1M")
    assert [k["c"] for k in ohlc] == [1123.49, 1124.51] and latest == 1124.51
    assert mf._nav_to_paise("498.6201") == 49862.01
