"""The Sunday email reaches everyone who is due, once, over the three runs.

3,200 made-up students, a made-up database and a made-up Resend. The internet
is closed for this script, so it cannot send a real email.
"""
import importlib.util
import json
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "handlers"))


def closed(*a, **k):
    raise AssertionError("this test may not use the internet")


urllib.request.urlopen = closed
spec = importlib.util.spec_from_file_location("weekly", ROOT / "handlers" / "weekly-report.py")
W = importlib.util.module_from_spec(spec)
spec.loader.exec_module(W)
W.SEND_ON, W.RESEND_KEY = True, "made-up"
W.print = lambda *a: None      # its notes for the log

bad = []


def check(name, got, want):
    if got != want:
        bad.append(name)
        print(f"FAIL  {name}\n      got {got!r}, right {want!r}")


class World:
    """batch_s: seconds one batch takes; faults: {(what, nth call): error}."""

    def __init__(self, people=3200, batch_s=0.5, faults=None):
        self.now, self.batch_s, self.faults = 0.0, batch_s, dict(faults or {})
        self.people = [{"user_id": f"u{i:05d}", "email": f"u{i}@example.com", "display_name": "Asha", "value_now": 10200000,
                        "value_then": 10000000, "trades": 2, "best_symbol": "TCS", "best_pct": 3.1,
                        "worst_symbol": "ITC", "worst_pct": -1.2} for i in range(people)]
        self.open, self.bad_address, self.old_database = {}, set(), False
        self.marked, self.inbox, self.keys, self.calls, self.failed = set(), {}, {}, {}, 0

    def fault(self, what):
        self.calls[what] = self.calls.get(what, 0) + 1
        return self.faults.get((what, self.calls[what]))

    def rpc(self, name, args, timeout=30):
        if name == "weekly_report_due":
            self.now += 4
            if (e := self.fault("due")):
                raise e
            return [p for p in self.people if p["user_id"] not in self.marked][:min(args["p_limit"], W.PAGE)]
        if name == "log_weekly_skips" and (e := self.fault("skips")):
            raise e
        if name.startswith("weekly_batch"):
            if self.old_database:
                raise urllib.error.HTTPError("x", 404, "no such function", {}, None)
            if name == "weekly_batch_start":
                self.open.setdefault(args["p_key"], json.loads(json.dumps(args["p_rows"])))
            elif name == "weekly_batch_done":
                self.open.pop(args["p_key"], None)
            else:
                return [{"key": k, "rows": r} for k, r in self.open.items()]
        if name == "mark_weekly_report_sent":
            if (e := self.fault("mark")):
                raise e
            self.marked |= {m["user_id"] for m in args["p_rows"]}
        if name == "log_send_failed":
            self.failed += len(args["p_rows"])
        return 0

    def resend(self, items, key):
        self.now += self.batch_s
        e = self.fault("send")
        if e and e != "answer lost":
            raise e
        if any(i["to"][0] in self.bad_address for i in items):
            raise urllib.error.HTTPError("x", 422, "invalid to", {}, None)
        if key not in self.keys:              # Resend: same key, same emails, sent once
            self.keys[key] = [i["to"][0] for i in items]
            for to in self.keys[key]:
                self.inbox[to] = self.inbox.get(to, 0) + 1
        if e:
            raise TimeoutError("answer lost")
        return {"data": [{"id": to} for to in self.keys[key]]}

    def runs(self, n):
        W._rpc, W._resend_batch = self.rpc, self.resend
        W.time = type("T", (), {"monotonic": lambda _=None: self.now, "sleep": lambda s, _=None: setattr(self, "now", self.now + s)})
        out, self.took = [], []
        for _ in range(n):
            start = self.now
            try:
                out.append(W.run(send=True)[0])
            except Exception as e:
                out.append({"ok": False, "error": str(e)})
            self.took.append(self.now - start)
        return out

    def once(self):
        return (len(self.inbox), max(self.inbox.values(), default=0))


w = World(); w.runs(1)
check("3,200 students in one normal run", w.once(), (3200, 1))
check("inside the 60 s limit", max(w.took) < 58, True)

w = World(batch_s=2.0); w.runs(3)
check("a slow morning: three runs reach all", w.once(), (3200, 1))
check("a slow morning: no run is cut off", max(w.took) < 58, True)

slow = urllib.error.HTTPError("x", 500, "statement timeout", {}, None)
w = World(faults={("due", 1): slow}); w.runs(1)
check("the list fails once", w.once(), (3200, 1))
w = World(faults={("due", i): slow for i in (1, 2, 3)})
check("the list fails for a whole run", w.runs(1)[0]["ok"], False)
w.runs(1)
check("and the next run sends", w.once(), (3200, 1))

w = World(faults={("send", 3): "answer lost"}); w.runs(3)
check("Resend's answer gets lost: nobody gets two", w.once(), (3200, 1))
w = World(faults={("mark", 2): slow}); w.runs(3)
check("marking fails once: nobody gets two", w.once(), (3200, 1))
w = World(faults={("send", i): slow for i in (4, 5, 6)}); w.runs(1)
check("a batch refused three times is logged", w.failed, 100)
w.runs(1)
check("and the next run sends it", w.once(), (3200, 1))

w = World(batch_s=12, faults={("send", i): TimeoutError() for i in range(1, 99)}); w.runs(1)
check("Resend is down: the run still ends in time", max(w.took) < 58, True)

w = World(); w.runs(1); n = w.calls["send"]; w.runs(2)
check("the later runs send nothing when all have it", w.calls["send"], n)

# The run ends between sending and marking, and one of the 100 turns the email off.
for old in (False, True):
    w = World(faults={("mark", i): slow for i in (7, 8, 9)}); w.old_database = old; w.runs(1)
    w.people = [p for p in w.people if p["user_id"] != "u00605"]; w.runs(2)
    if not old:
        check("cut off before the mark, one left: nobody gets two", w.once(), (3200, 1))
        check("no batch stays written down", w.open, {})
    else:
        check("the functions for it are not there yet: still sent to all", len(w.inbox), 3200)

w = World(); w.bad_address = {"u250@example.com"}; out = w.runs(3)
check("one address is refused: all others get it", w.once(), (3199, 1))
check("and the last run asks only for that one", out[2]["due_users"], 1)
check("only that student is logged as failed", w.failed, 3)

w = World(faults={("skips", i): slow for i in range(1, 9)}); w.runs(1)
check("the note for the statistics fails: the email goes out", w.once(), (3200, 1))

# The words.
one = World(people=1).people[0]
check("a change of less than 0.01% has no sign", W.summary({**one, "value_now": 9999960, "value_then": 10000000})[2], "Your week: −₹0.40 (0.00%)")
check("nothing moved", W.mover_lines({**one, "best_pct": 0, "worst_pct": "0.00"}, "|", False), "Best: TCS 0.00%|Unchanged: ITC 0.00%")
check("a small gain", W.mover_lines({**one, "worst_pct": 0.5}, "|", False), "Best: TCS +3.10%|Smallest gain: ITC +0.50%")
single = {**one, "worst_symbol": "TCS", "worst_pct": 3.1}
check("one of three has data", W.mover_lines({**single, "held": 3}, "|", False), "One of your stocks: TCS +3.10%")
check("the only one", W.mover_lines({**single, "held": 1}, "|", False), "Your stock: TCS +3.10%")
check("the true day", "On 24 Dec: ₹1,00,000.00" in W.render({**one, "since": "2026-12-24"})[2], True)
div = {**one, "coming_paise": 500000, "coming_n": 1, "coming_symbol": "ITC", "coming_on": "2027-01-29"}
for where in (1, 2):
    check("a dividend on its way", "₹5,000.00 of dividends is on its way, ITC on 29 January." in W.render(div)[where], True)
    check("none on its way", "dividends" in W.render(one)[where], False)
check("two of them", W.coming_line({**div, "coming_n": 2}), "₹5,000.00 of dividends is on its way, the next is ITC on 29 January.")

crons = [c["schedule"] for c in json.loads((ROOT / "vercel.json").read_text(encoding="utf-8"))["crons"]
         if c["path"] == "/api/weekly-report?send=1"]
check("three runs on Sunday, ten minutes apart", crons, ["30 4 * * 0", "40 4 * * 0", "50 4 * * 0"])

# Every email names the year it goes out in, by the clock in India.
real_time = time.time
for utc, year in ((1798741799, "2026"), (1798741800, "2027"), (1830277800, "2028")):    # the last second of 2026, then two New Years
    time.time = lambda: utc
    foot = re.search(r"© (\d+) StockSaathi", W.L.page("t", "p", ("a", "b", "c"), [], "r"))
    time.time = real_time
    check(f"the year in the foot of an email in {year}", foot and foot.group(1), year)

print("weekly email: " + (f"{len(bad)} failed" if bad else "ok"))
sys.exit(1 if bad else 0)
