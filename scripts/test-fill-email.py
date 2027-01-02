#!/usr/bin/env python3
"""The email about a filled order says what changed since (handlers/fill-email.py):
a split, a new name, a reset.

No network: the database is a stand-in.
Usage: python scripts/test-fill-email.py   (exit 1 on a fault)
"""
import importlib.util
import sys
import urllib.parse
from pathlib import Path

H = Path(__file__).resolve().parent.parent / "handlers"
sys.path.insert(0, str(H))
spec = importlib.util.spec_from_file_location("fill_email", H / "fill-email.py")
F = importlib.util.module_from_spec(spec)
spec.loader.exec_module(F)

failed = 0


def check(name, got, want):
    global failed
    if got != want:
        failed += 1
        print(f"FAIL  {name}\n      got {got!r}, want {want!r}")


def fill(nid, symbol, title, at="2027-01-04T04:30:00+00:00"):
    return {"id": nid, "title": title, "body": "At ₹2,000.00.", "url": f"/stocks/{symbol}", "symbol": symbol, "side": "BUY", "at": at}


def adj(user, symbol, ex_date, factor):
    return {"user_id": user, "symbol": symbol, "ex_date": ex_date, "factor": factor}


DUE = [
    {"user_id": "split", "email": "a@example.test", "display_name": "Asha", "fills": [fill("n1", "XCO", "Buy 10 XCO filled")]},
    {"user_id": "name", "email": "b@example.test", "display_name": "Ravi", "fills": [fill("n2", "ICICIPRULI", "Buy 10 ICICIPRULI filled")]},
    {"user_id": "reset", "email": "c@example.test", "display_name": "Mira", "fills": [fill("n3", "TCS", "Buy 10 TCS filled")]},
    {"user_id": "half", "email": "d@example.test", "display_name": "Jay", "fills": [fill("n4", "TCS", "Buy 1 TCS filled"), fill("n5", "INFY", "Buy 2 INFY filled")]},
    {"user_id": "before", "email": "e@example.test", "display_name": "Uma", "fills": [fill("n6", "XCO", "Buy 3 XCO filled", "2027-01-05T04:30:00+00:00")]},
    {"user_id": "sold", "email": "f@example.test", "display_name": "Dev", "fills": [fill("n7", "XCO", "Buy 4 XCO filled")]},
    {"user_id": "both", "email": "g@example.test", "display_name": "Anu", "fills": [fill("n8", "OLDCO", "Buy 5 OLDCO filled")]},
    {"user_id": "merge", "email": "h@example.test", "display_name": "Om", "fills": [fill("n9", "TENCO", "Buy 100 TENCO filled")]},
    {"user_id": "noid", "email": "i@example.test", "display_name": "Ila", "fills": [fill("n10", "TCS", "Buy 6 TCS filled")]},
]
TABLES = {
    "notifications": [{"id": f"n{i}", "payload": {"order_id": f"o{i}"}} for i in range(1, 10)] + [{"id": "n10", "payload": {}}],
    # o3 and o5 went with a reset.
    "limit_orders": [{"id": "o1", "symbol": "XCO"}, {"id": "o2", "symbol": "ICICILIFE"}, {"id": "o4", "symbol": "TCS"}, {"id": "o6", "symbol": "XCO"},
                     {"id": "o7", "symbol": "XCO"}, {"id": "o8", "symbol": "NEWCO"}, {"id": "o9", "symbol": "TENCO"}],
    "holding_adjustments": [adj("split", "XCO", "2027-01-05", 2), adj("before", "XCO", "2027-01-05", 2), adj("sold", "XCO", "2027-01-05", 2),
                            adj("both", "NEWCO", "2027-01-05", 1.5), adj("merge", "TENCO", "2027-01-05", 0.1), adj("name", "ICICILIFE", "2026-06-05", 2)],
    "holdings": [{"user_id": "split", "symbol": "XCO", "qty": 20}, {"user_id": "before", "symbol": "XCO", "qty": 3}, {"user_id": "both", "symbol": "NEWCO", "qty": 7.5},
                 {"user_id": "merge", "symbol": "TENCO", "qty": 10}, {"user_id": "name", "symbol": "ICICILIFE", "qty": 10}],
}
asked = []


def rows(table, query):
    """Answers like the REST interface: col=in.(a,b) picks rows."""
    asked.append(table)
    out = TABLES[table]
    for col, cond in urllib.parse.parse_qsl(query):
        if cond.startswith("in.("):
            pick = {x.strip('"') for x in cond[4:-1].split(",")}
            out = [r for r in out if str(r[col]) in pick]
        elif cond.startswith("gte."):
            out = [r for r in out if r[col] >= cond[4:]]
    return out


posted, logged = [], []
F._rpc = lambda name, args, timeout=20: [dict(u, fills=[dict(f) for f in u["fills"]]) for u in DUE] if name == "fill_email_due" else logged.extend(args.get("p_rows") or [])
F._rows = rows
F._resend_batch = lambda items, key: (posted.extend(items), {"data": [{"id": str(i)} for i, _ in enumerate(items)]})[1]
F.SEND_ON, F.RESEND_KEY = True, "x"

ans, _ = F.run(send=True)
mail = {m["to"][0][0]: m for m in posted}
text = lambda k: mail[k]["text"] if k in mail else None
has = lambda k, words: words in (text(k) or "") and words.replace("'", "&#x27;") in mail[k]["html"]

check("a split since", has("a", "Since then XCO was split or gave bonus shares: 1 share became 2. You have 20 now."), True)
check("the line of the fill stays", "- Buy 10 XCO filled At ₹2,000.00." in (text("a") or ""), True)
check("a new name since", has("b", "ICICIPRULI is called ICICILIFE now."), True)
check("an old split is not new", "split" in (text("b") or ""), False)
check("the button of a renamed share", "/stocks/ICICILIFE" in (mail.get("b") or {"html": ""})["html"], True)
check("after a reset: no email", "c" in mail, False)
check("one of two orders is gone", [mail["d"]["subject"], "INFY" in text("d")], ["Buy 1 TCS filled", False])
check("filled after the split: nothing to add", "Since" in text("e"), False)
check("split, and all sold", has("f", "Since then XCO was split or gave bonus shares: 1 share became 2.") and "You have" not in text("f"), True)
check("both", has("g", "OLDCO is called NEWCO now. Since then it was split or gave bonus shares: 2 shares became 3. You have 7.5 now."), True)
check("fewer shares", has("h", "Since then 10 shares of TENCO became 1. You have 10 now."), True)
check("a note without an order number is sent as before", "Buy 6 TCS filled" in (text("i") or ""), True)
check("only what was sent is written down", sorted(i for r in logged for i in r["ids"]), ["n1", "n10", "n2", "n4", "n6", "n7", "n8", "n9"])
check("the count", [ans["sent_users"], ans["sent_fills"]], [8, 8])

# The questions fail: the emails go out as they were, and the answer says so.
posted.clear()


def broken(table, query):
    raise OSError("no answer")


F._rows = broken
ans, _ = F.run(send=True)
check("questions failed: all are sent", len(posted), 9)
check("and it is said", ans.get("changes_unknown"), True)

print("fill email: ok" if not failed else f"{failed} fault(s)")
sys.exit(1 if failed else 0)
