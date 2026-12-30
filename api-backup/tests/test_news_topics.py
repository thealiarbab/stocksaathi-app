"""News on one subject (?topic=) and the clock of the news search."""
import json
import pathlib
import sys
from datetime import datetime, timedelta, timezone

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2] / "handlers"))
import _news_topics as t  # noqa: E402
import news  # noqa: E402

IST = timezone(timedelta(hours=5, minutes=30))
NOW = int(datetime(2026, 12, 30, 15, 0, tzinfo=IST).timestamp() * 1000)


def ist(ms):
    return datetime.fromtimestamp(ms / 1000, IST).strftime("%Y-%m-%d %H:%M")


def test_search_times_are_us_west_coast():
    assert ist(news.bing_ts("Wed, 30 Dec 2026 01:09:00 GMT")) == "2026-12-30 14:39"     # winter: 8 hours
    assert ist(news.bing_ts("Wed, 15 Jul 2026 01:00:00 GMT")) == "2026-07-15 13:30"     # summer: 7 hours
    assert news.bing_ts("") is None


def test_times_of_the_official_feeds():
    assert ist(t.when("30 Dec, 2026 +0530")) == "2026-12-30 12:00"
    assert ist(t.when("Wed, 30 Dec 2026 14:45:00")) == "2026-12-30 14:45"
    assert t.when("soon") is None


def feed(*rows):
    return "<rss>" + "".join(f"<item><title>{h}</title><link>https://x.in/{i}</link><pubDate>{d}</pubDate></item>"
                             for i, (h, d) in enumerate(rows)) + "</rss>"


def test_paperwork_is_left_out_and_one_rule_is_one_entry():
    got = t.official_items(feed(
        ("Key decisions taken in the SEBI Board Meeting", "22 Dec, 2026 +0530"),
        ("91-Day T-Bill Auction Result: Cut-off", "30 Dec, 2026 +0530"),
        ("Order in the matter of ABC Limited", "29 Dec, 2026 +0530"),
        ("RBI (Rural Banks &#8211; Digital Banking Channels Authorisation) Amendment Directions, 2026", "29 Dec, 2026 +0530"),
        ("RBI (Urban Banks &#8211; Digital Banking Channels Authorisation) Amendment Directions, 2026", "29 Dec, 2026 +0530"),
        ("An old circular", "1 Jan, 2026 +0530")), "SEBI", NOW)
    assert [x["h"][:12] for x in got] == ["Key decision", "RBI (Rural B"]
    assert "tail" not in got[0]


def test_article_text():
    body = "Metal shares fell. " * 60
    page = f'<script type="application/ld+json">{json.dumps({"articleBody": body})}</script><p>menu</p>'
    assert t.article_text(page).startswith("Metal shares fell.") and len(t.article_text(page).split()) <= t.WORDS
    long = "Foreign investors sold shares for a third day as crude oil rose and the rupee fell."
    assert t.article_text(f"<script>var a='<p>no</p>'</script><p>{long}</p><p>Share</p>") == long


def item(h, u, ms):
    return {"h": h, "s": "", "src": "Paper", "u": u, "ts": ms}


def test_only_known_publishers_are_opened(monkeypatch):
    opened = []

    def fake(url, ua, timeout, opener=None):
        opened.append(url)
        if "yahoo" in url:
            return json.dumps({"chart": {"result": [{"timestamp": [1, 2], "indicators": {"quote": [{"close": [80, 84]}]}}]}})
        return "<p>" + "Crude oil rose and shares fell on Wednesday afternoon in Mumbai. " * 20 + "</p>"
    monkeypatch.setattr(t, "_open", fake)
    found = [item("Why the market fell today", "https://www.livemint.com/a", NOW), item("Markets", "https://evil.example/b", NOW),
             item("Is the market open or closed today?", "https://www.livemint.com/c", NOW), item("Old", "https://www.livemint.com/d", NOW - 30 * t.DAY)]
    out = t.build_topic("market", lambda q, f: found, "ua", now=NOW)
    assert [x["h"] for x in out["items"]] == ["Why the market fell today", "Markets"]
    assert "b" in out["items"][0] and "b" not in out["items"][1]
    assert not any("evil" in u for u in opened)
    assert out["world"][0]["change_pct"] == 5.0


def test_a_finished_market_has_the_time_of_its_close():
    import time
    now = int(time.time())
    reply = {"chart": {"result": [{"timestamp": [1, now - 40000], "indicators": {"quote": [{"close": [80, 84]}]},
                                   "meta": {"regularMarketTime": now - 16000, "currentTradingPeriod": {"regular": {"start": now + 9000, "end": now + 32000}}}}]}}
    row = t.world_row("^GSPC", "S&P 500 (US)", "points", reply)
    assert row["ts"] == (now - 16000) * 1000 and row["closed"] is True
    reply["chart"]["result"][0]["meta"] = {"regularMarketTime": now - 60, "currentTradingPeriod": {"regular": {"start": now - 9000, "end": now + 9000}}}
    assert "closed" not in t.world_row("^GSPC", "S&P 500 (US)", "points", reply)


def test_the_month_and_quarter_with_published_figures():
    ms = lambda *a: int(datetime(*a, tzinfo=t.IST).timestamp() * 1000)
    assert t.last_published(ms(2026, 12, 30)) == {"month": "November", "quarter": "September"}
    assert t.last_published(ms(2027, 1, 5)) == {"month": "November", "quarter": "September"}
    assert t.last_published(ms(2027, 3, 14)) == {"month": "February", "quarter": "December"}
    assert t.last_published(ms(2027, 11, 20)) == {"month": "October", "quarter": "June"}
    assert not any("{" in q.format(**t.last_published(ms(2027, 6, 1))) for x in t.TOPICS.values() for q, _ in x[0])


def test_a_past_day_brings_only_its_own_stories(monkeypatch):
    monkeypatch.setattr(t, "_open", lambda *a, **k: "")
    found = [item("Sensex falls 786 points", "https://a.in/1", NOW - 6 * t.DAY), item("Sensex today", "https://a.in/2", NOW)]
    out = t.build_topic("market", lambda q, f: found, "ua", day="2026-12-24", now=NOW)
    assert [x["h"] for x in out["items"]] == ["Sensex falls 786 points"]


def test_nothing_found_is_an_error_not_an_empty_answer(monkeypatch):
    def down(*a, **k):
        raise OSError("down")
    monkeypatch.setattr(t, "_open", down)
    assert t.build_topic("sebi", down, "ua", now=NOW) is None
