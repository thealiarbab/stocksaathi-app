"""GET /api/admin-warm-funds: saves past NAVs of funds that have no recent copy.

/api/mf-history shows a saved copy (mf_nav_history) when mfapi.in is slow, but
a copy only appeared once a visitor had opened that fund in a good minute. For
a fund nobody has asked for lately mfapi.in can take 17 to 31 s: longer than any
page waits, so the first visitor got an error. This call can wait that long.

One call asks for FUNDS_PER_CALL funds at once and says how many are left. The
workflow fund-history.yml repeats it. Which funds: admin_funds_to_save() (held,
ordered or opened in the last 100 days, no copy from the last 7 days).

Do not move this to pg_net: its worker waits for the slowest answer before it
sends anything else, sign-up mails and order matching included.

Auth: Authorization: Bearer <ADMIN_TOKEN> or <CRON_SECRET>.
"""

import hmac
import importlib.util
import json
import os
import pathlib
import sys
import time
from http.server import BaseHTTPRequestHandler

_DIR = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(_DIR))
import _supa_http  # noqa: E402

_spec = importlib.util.spec_from_file_location("ss_warm_mf_history", _DIR / "mf-history.py")
mf = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(mf)

ADMIN_TOKEN = os.environ.get("ADMIN_TOKEN", "").strip()
CRON_SECRET = os.environ.get("CRON_SECRET", "").strip()

# mfapi.in is a free service: few at a time.
FUNDS_PER_CALL = 4
# Vercel ends the call at 60 s; what is left is for saving.
WAIT_S = 42


def _auth_ok(header):
    if not header or not header.startswith("Bearer "):
        return False
    tok = header[7:].strip().encode()
    return any(s and hmac.compare_digest(tok, s.encode()) for s in (ADMIN_TOKEN, CRON_SECRET))


def _wanted():
    """(codes to ask for now, how many funds lack a recent copy)."""
    status, body = _supa_http.request(
        "POST", "/rest/v1/rpc/admin_funds_to_save", headers=mf._supa_headers(), timeout=8,
        body=json.dumps({"p_limit": FUNDS_PER_CALL}).encode())
    if status != 200:
        raise RuntimeError(f"admin_funds_to_save answered {status}")
    d = json.loads(body)
    return [c for c in d["codes"] if mf._CODE_RE.match(c)], d["left"]


def warm():
    codes, left = _wanted()
    end = time.monotonic() + WAIT_S
    waits = [(c, mf._start_get(mf.mfapi_request(c), WAIT_S)) for c in codes]
    saved = 0
    for code, wait in waits:
        answer = mf._parse_answer(wait(end - time.monotonic()))
        if answer and mf.save_answer(code, answer, 3):
            saved += 1
    return {"ok": True, "asked": len(codes), "saved": saved, "left": max(0, left - saved)}


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if not _auth_ok(self.headers.get("Authorization")):
            return self._json(401, {"ok": False, "error": "unauthorized"})
        try:
            self._json(200, warm())
        except Exception as e:
            self._json(500, {"ok": False, "error": type(e).__name__})

    do_POST = do_GET

    def _json(self, code, obj):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
