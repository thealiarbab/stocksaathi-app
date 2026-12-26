// What comes after a tool's name: "/chart " asks for a stock, "/whatif TCS " for
// an amount. The list above Saathi's box shows the answers to tap, so nobody has
// to know a ticker or how a command is written. The last tap sends it.
import { getState } from "../../state.js";
import { getInstrument, getAllInstruments } from "../../data/universe.js";
import { sharesLike } from "../../features/stockSearch.js";
import { isUi2 } from "../../features/ui2.js";
import { pin, shortName } from "../stock/view2.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const BIG = ["RELIANCE", "TCS", "HDFCBANK", "INFY", "ICICIBANK", "SBIN"];
const WORDS = ["P/E", "Market cap", "Dividend yield", "52-week high", "Beta", "SIP", "NAV", "ETF", "Stop loss", "Limit order", "Volume", "Expense ratio", "Diversification", "Compounding", "Bull market", "Bear market", "IPO", "Bonus issue", "Stock split", "Nifty 50"];
const RANGE = /^\d+\s*(d|days?|w|wks?|weeks?|m|mo|months?|y|yrs?|years?)$/i;
const listed = (w) => { const i = getInstrument(String(w || "").toUpperCase()); return i && !i._stub && i.kind !== "MF" ? i.symbol : null; };

/** Their own shares first, then the best known ones; with letters typed, the companies these fit. */
function shares(typed, not) {
  const all = getAllInstruments();
  const own = Object.entries(getState().holdings || {}).filter(([s, h]) => !s.startsWith("MF_") && Number(h.qty) > 0).map(([s]) => s);
  const syms = typed ? sharesLike(typed, all, 6) : [...new Set([...own, ...BIG])];
  return syms.filter((s) => s !== not && getInstrument(s)).slice(0, 5);
}
const shareRow = (sym, fill, send) => {
  const inst = getInstrument(sym), name = shortName(inst, sym);
  return { fill, send, html: `${isUi2() ? pin(inst, sym, { eager: true }) : ""}<b>${esc(name)}</b><em>${esc(sym)}</em>`, share: true };
};
const plain = (label, fill, send) => ({ fill, send, html: `<b>${esc(label)}</b>` });

/** { title, rows } for the text in the box, or null when there is nothing to pick. */
export function nextStep(text) {
  const m = /^\/(chart|compare|whatif|explain)\s+([\s\S]*)$/i.exec(String(text || ""));
  if (!m) return null;
  const hi = !!getState()?.settings?.hinglish, L = (en, h) => (hi ? h : en);
  const cmd = "/" + m[1].toLowerCase(), rest = m[2], typed = rest.trim(), parts = typed ? typed.split(/\s+/) : [];
  const done = (title, rows) => (rows.length ? { title, rows } : null);

  if (cmd === "/explain") {
    const q = typed.toLowerCase(), hit = WORDS.filter((w) => w.toLowerCase().includes(q)).slice(0, 5);
    if (hit.length === 1 && hit[0].toLowerCase() === q) return null;
    return done(L("Which word?", "Kaunsa word?"), hit.map((w) => plain(w, `${cmd} ${w}`, true)));
  }
  if (cmd === "/chart") {
    if (parts.some((p) => RANGE.test(p))) return null;          // written out in full
    return done(L("Which stock?", "Kaunsa stock?"), shares(typed).map((s) => shareRow(s, `${cmd} ${s} 6m`, true)));
  }
  const first = parts.length && /\s/.test(rest) ? listed(parts[0]) : null, more = parts.slice(1);
  if (cmd === "/compare") {
    if (!first) return done(L("Which stock first?", "Pehla stock?"), shares(typed).map((s) => shareRow(s, `${cmd} ${s} `, false)));
    if (more.some((p) => RANGE.test(p))) return null;
    const q = more.filter((p) => !/^(vs\.?|and|with|or|&)$/i.test(p)).join(" ");
    return done(L(`${first} next to which stock?`, `${first} ke saath kaunsa stock?`), shares(q, first).map((s) => shareRow(s, `${cmd} ${first} ${s} 1y`, true)));
  }
  if (!first) return done(L("Which stock?", "Kaunsa stock?"), shares(typed).map((s) => shareRow(s, `${cmd} ${s} `, false)));
  if (!more.length) return done(L("How much money?", "Kitne paise?"), [["\u20B91,000", 1000], ["\u20B910,000", 10000], ["\u20B91,00,000", 100000]].map(([t, n]) => plain(t, `${cmd} ${first} ${n} `, false)));
  if (more.length > 1 || !/\d/.test(more[0]) || !/\s$/.test(rest)) return null;
  return done(L("How long ago?", "Kitne time pehle?"), [["1 year", "1 saal", "1y"], ["3 years", "3 saal", "3y"], ["5 years", "5 saal", "5y"]].map(([en, h, t]) => plain(L(en, h), `${cmd} ${first} ${more[0]} ${t}`, true)));
}
