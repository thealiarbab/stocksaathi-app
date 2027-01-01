"""Every Python API route is marked public or locked, and behaves that way.

A new handler fails here until it is added to PUBLIC or LOCKED. A locked route
must answer 401/403 to a caller with no token or a wrong one, for GET and POST,
before it opens any connection, and must stay closed when the server's secrets
are missing altogether.

The /api/ai ops have the same check in scripts/check-op-access.mjs.
"""

import http.client
import importlib.util
import pathlib
import socket
import sys

import pytest

HANDLERS = pathlib.Path(__file__).resolve().parents[2] / "handlers"
sys.path.insert(0, str(HANDLERS))

# Market data, public settings, or a page opened by a random share code.
PUBLIC = {
    "index", "health", "config", "quote", "quotes", "live-quote", "universe-quotes",
    "range52w", "news", "history", "mf-history", "fundamentals", "screener", "card-og",
}
# Needs ADMIN_TOKEN or CRON_SECRET.
LOCKED = {
    "admin-signup-stats", "admin-sync-instruments", "admin-sync-fundamentals",
    "admin-sync-mf", "admin-refresh-fundamentals", "admin-snapshot-portfolios",
    "admin-warm-quotes", "admin-warm-funds", "admin-split-watch", "admin-ingest-eod", "match-orders", "fill-email",
    "weekly-report", "email-status",
}

ADMIN = "admin-token-for-this-test-only"
CRON = "cron-secret-for-this-test-only"


class NetworkUsed(BaseException):
    """BaseException, so a handler's own `except Exception` cannot hide it."""


def _load_app(monkeypatch, with_secrets):
    """A fresh app: handlers read their secrets when the module is loaded."""
    for name in list(sys.modules):
        if name.startswith("ss_handler_") or name in ("_shim", "_ops", "_supa_http"):
            monkeypatch.delitem(sys.modules, name)
    monkeypatch.setenv("SUPABASE_URL", "https://db.invalid")
    monkeypatch.setenv("SUPABASE_ANON_KEY", "anon-test")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "service-test")
    monkeypatch.setenv("RESEND_API_KEY", "resend-test")
    for key, value in (("ADMIN_TOKEN", ADMIN), ("CRON_SECRET", CRON)):
        if with_secrets:
            monkeypatch.setenv(key, value)
        else:
            monkeypatch.delenv(key, raising=False)

    def refuse(*_a, **_k):
        raise NetworkUsed()

    monkeypatch.setattr(http.client.HTTPConnection, "connect", refuse)
    monkeypatch.setattr(http.client.HTTPSConnection, "connect", refuse)
    monkeypatch.setattr(socket, "create_connection", refuse)
    spec = importlib.util.spec_from_file_location("_shim", HANDLERS / "_shim.py")
    shim = importlib.util.module_from_spec(spec)
    monkeypatch.setitem(sys.modules, "_shim", shim)
    spec.loader.exec_module(shim)
    return shim


def test_every_route_is_marked():
    stems = {p.stem for p in HANDLERS.glob("*.py") if not p.stem.startswith("_")}
    unmarked = stems - PUBLIC - LOCKED
    assert not unmarked, f"decide who may call these, then mark them in this file: {sorted(unmarked)}"
    assert not (PUBLIC | LOCKED) - stems, "marked here but gone from handlers/"
    assert not PUBLIC & LOCKED


@pytest.fixture(scope="module", params=[True, False], ids=["secrets set", "secrets missing"])
def client(request):
    from starlette.testclient import TestClient

    with pytest.MonkeyPatch.context() as monkeypatch:
        app = _load_app(monkeypatch, request.param).create_app()
        with TestClient(app, raise_server_exceptions=True) as c:
            yield c


@pytest.mark.parametrize("stem", sorted(LOCKED))
def test_locked_route_refuses_strangers(stem, client):
    # A wrong token of the right length, an empty one, and the marks a real
    # scheduled call carries, which anyone can copy.
    attempts = [{}, {"Authorization": "Bearer "}, {"Authorization": "Bearer " + "x" * len(ADMIN)},
                {"Authorization": "Bearer " + "x" * len(CRON)}, {"x-vercel-cron": "1"},
                {"User-Agent": "vercel-cron/1.0"}]
    for headers in attempts:
        for query in ("", "?send=1", "?preview=1&dry=1&force=1&debug=1&test=1&cached=1"):
            for method in ("GET", "POST"):
                r = client.request(method, f"/api/{stem}{query}", headers=headers)
                assert r.status_code in (401, 403, 405), (
                    f"{method} /api/{stem}{query} answered {r.status_code} to a caller with {headers or 'no token'}"
                )
