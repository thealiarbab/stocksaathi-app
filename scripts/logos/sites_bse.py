"""Step 1 of the logo build: every BSE-listed company's own website address.

BSE's company page shows it ("Corp Information"). The address behind that
page answers a real browser on bseindia.com and refuses a plain script, so
this opens the page in headless Chromium and asks from inside it.

usage: python scripts/logos/sites_bse.py <repo_root> <work_dir> [limit]
writes <work_dir>/sites_bse.json  { "<bse code>": "<address or empty>" }
Safe to stop and run again: codes already answered are skipped.
"""
import json
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(sys.argv[1]).resolve()
WORK = Path(sys.argv[2]).resolve()
LIMIT = int(sys.argv[3]) if len(sys.argv) > 3 else 0
OUT = WORK / "sites_bse.json"
START = "https://www.bseindia.com/stock-share-price/reliance-industries-ltd/reliance/500325/corp-information/"

ASK = """async (codes) => {
  const out = {};
  let i = 0;
  const work = async () => {
    while (i < codes.length) {
      const c = codes[i++];
      try {
        const r = await fetch('https://api.bseindia.com/BseIndiaAPI/api/CorpInfoNew/w?scripcode=' + c);
        if (!r.ok) { out[c] = '!' + r.status; continue; }
        const j = await r.json();
        out[c] = ((j.Table1 && j.Table1[0] && j.Table1[0].sURL) || '').trim();
      } catch (e) { out[c] = '!err'; }
    }
  };
  await Promise.all([work(), work(), work(), work(), work(), work()]);
  return out;
}"""


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    WORK.mkdir(parents=True, exist_ok=True)
    uni = json.loads((ROOT / "js/data/universeFull.json").read_text(encoding="utf-8"))
    codes = sorted({str(r["bseScripCd"]) for r in uni if r.get("kind") != "ETF" and r.get("isin") and r.get("listed") is not False and r.get("bseScripCd")})
    done = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {}
    todo = [c for c in codes if c not in done or done[c].startswith("!")]
    if LIMIT:
        todo = todo[:LIMIT]
    print("codes", len(codes), "already", len(codes) - len([c for c in codes if c not in done or done[c].startswith('!')]), "to ask", len(todo), flush=True)
    if not todo:
        return
    with sync_playwright() as pw:
        # Headless Chromium names itself "HeadlessChrome" and BSE answers it
        # "Access Denied". Headless Firefox is served like any browser.
        browser = pw.firefox.launch()
        ctx = browser.new_context(viewport={"width": 1366, "height": 768}, locale="en-IN")
        page = ctx.new_page()
        page.goto(START, wait_until="domcontentloaded", timeout=60000)
        page.wait_for_timeout(4000)
        print("page title:", page.title()[:60], flush=True)
        fails = 0
        for n in range(0, len(todo), 60):
            part = todo[n:n + 60]
            got = page.evaluate(ASK, part)
            done.update(got)
            OUT.write_text(json.dumps(done), encoding="utf-8")
            bad = sum(1 for v in got.values() if v.startswith("!"))
            fails = fails + 1 if bad > len(part) // 2 else 0
            print("asked", min(n + 60, len(todo)), "of", len(todo), "| with a site so far", sum(1 for v in done.values() if v and not v.startswith("!")), "| refused in this batch", bad, flush=True)
            if fails >= 3:
                print("three batches refused in a row: stopping", flush=True)
                break
            page.wait_for_timeout(600)
        browser.close()


main()
