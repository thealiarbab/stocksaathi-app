// =============================================================================
// CHAT CARDS — StockSaathi tools inside the coach chat.
//
// Slash commands that answer from the app's own data, instantly and with no
// AI call: an interactive price chart, a two-stock comparison, a "what if I
// had invested" calculator, a portfolio snapshot and glossary explanations.
// Each becomes an assistant message carrying `card` (the parameters) and a
// plain-text summary in `text`, so follow-up questions and share links
// read the same numbers the card shows.
//
// Cards are drawn after the messages render (hydrateCards): the chart data
// is fetched then, so an old chat redraws with current prices. Only real
// exchange data is drawn; getHistory's synthetic fallback is never shown.
// =============================================================================

import { isUi2 } from "./ui2.js";
import { getHistory, getQuoteBatch } from "../data/marketData.js";
import { getInstrument, getAllInstruments, ensureUniverseLoaded } from "../data/universe.js";
import { companyNamed } from "./stockSearch.js";
import { getState, getRealPricePaise, getPortfolioValue, pricesOnWay, getReservedCashPaise } from "../state.js";
import { PRICE_ON_ITS_WAY } from "../data/splitDay.js";
import { inTodaysShares } from "../data/shareEvents.js";
import { niftyCloses, cachedNiftyCloses } from "../data/indexCloses.js";
import { glossaryLookup } from "../data/glossary.js";

export const COMMANDS = [
  { cmd: "/chart",     args: "SYMBOL [1m|3m|6m|1y|5y]", hint: "Interactive price chart", hintHi: "Interactive price chart", example: "/chart TCS 6m",
    what: "Draws the real price line. Tap 1M to 5Y, switch on 20 or 50-day averages, drag to read any day.",
    whatHi: "Asli price ka chart. 1M se 5Y tak badlo, 20/50-din average on karo, ungli ghuma ke kisi bhi din ka price dekho." },
  { cmd: "/compare",   args: "A B [range]",            hint: "Two stocks on one chart, in %", hintHi: "Do stocks ek chart pe, % mein", example: "/compare INFY TCS 1y",
    what: "Puts two stocks on one chart, both starting at 0%, so you see which grew more.",
    whatHi: "Do stocks ek saath, dono 0% se shuru, taaki dikhe kaun zyada badha." },
  { cmd: "/whatif",    args: "SYMBOL AMOUNT PERIOD",   hint: "If you had invested back then", hintHi: "Agar tab invest kiya hota", example: "/whatif RELIANCE 10000 3y",
    what: "What an amount put in back then would be worth today, next to a Nifty 50 fund and a 7% FD.",
    whatHi: "Tab lagaye paise aaj kitne hote, Nifty 50 fund aur 7% FD ke saath compare karke." },
  { cmd: "/portfolio", args: "",                       hint: "Your holdings at a glance", hintHi: "Tumhare holdings ek nazar mein", example: "/portfolio",
    what: "Your holdings, cash and paper profit or loss on one card.",
    whatHi: "Tumhare holdings, cash aur on-paper profit/loss ek card pe." },
  { cmd: "/explain",   args: "TERM",                   hint: "A finance word in plain language", hintHi: "Finance ka word simple bhasha mein", example: "/explain p/e",
    what: "Any finance word in plain words, with a button to go deeper.",
    whatHi: "Koi bhi finance word aasaan bhasha mein, aur gehraai mein jaane ka button." },
  { cmd: "/help",      args: "",                       hint: "This guide", hintHi: "Yeh guide", example: "/help", what: "", whatHi: "" },
];

/** English or Hinglish, following the coach's language switch. */
const hi = () => !!getState()?.settings?.hinglish;
const L = (en, hin) => (hi() ? hin : en);

const RANGE_LABEL = { "1mo": "1 month", "3mo": "3 months", "6mo": "6 months", "1y": "1 year", "5y": "5 years" };
const RANGE_HI = { "1mo": "1 mahine", "3mo": "3 mahine", "6mo": "6 mahine", "1y": "1 saal", "5y": "5 saal" };
const interval = (r) => (r === "5y" ? "1wk" : "1d");

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const rs = (paise) => "₹" + (paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rs0 = (rupees) => "₹" + Math.round(rupees).toLocaleString("en-IN");
const pct = (x) => (x >= 0 ? "+" : "") + x.toFixed(2) + "%";
const day = (t) => new Date(t).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "2-digit", timeZone: "Asia/Kolkata" });

/** "tcs", "Infosys", "mod thread" -> a listed symbol, or null when none or several fit. */
export function resolveSymbol(word) {
  const w = String(word || "").trim();
  if (!w) return null;
  const inst = getInstrument(w.toUpperCase());
  if (inst && !inst._stub && inst.kind !== "MF") return inst.symbol;
  return companyNamed(w, getAllInstruments()).sym || null;
}

// A command without a stock ("/chart"), or with a name that fits several: ask,
// with choices to tap. Their own shares first. 89 of the 1,792 replies of 12 to
// 26 December 2026 were a bare "Which stock? Try /chart TCS 6m".
function askWhich(cmd, rest, said) {
  const { choices } = said ? companyNamed(said, getAllInstruments()) : {};
  const own = Object.entries(getState().holdings || {}).filter(([s, h]) => !s.startsWith("MF_") && Number(h.qty) > 0).map(([s]) => s);
  const syms = choices || [...new Set([...own, "RELIANCE", "TCS", "HDFCBANK"])].slice(0, 3);
  const line = (s) => `${cmd} ${s} ${rest}`.trim();
  return {
    text: choices
      ? L(`More than one company fits "${said}". Tap the one you mean.`, `"${said}" se ek se zyada company milti hain. Jo chahiye uspe tap karo.`)
      : L(`Which stock? Tap one, or type a name after ${cmd}, like \`${cmd} Infosys ${rest}\`.`, `Kaunsa stock? Ek pe tap karo, ya ${cmd} ke baad naam likho, jaise \`${cmd} Infosys ${rest}\`.`),
    next: syms.map(line),
  };
}
const named = (words) => /[a-z]{2}|\d{2,}[a-z]/i.test(words);

function parseRange(tok, dflt = "3mo") {
  const m = String(tok || "").toLowerCase().match(/^(\d+)\s*(m|mo|months?|y|yr|yrs|years?)$/);
  if (!m) return dflt;
  // The next longer view the charts have: "5m" is 6 months, "2y" is 5 years.
  const months = +m[1] * (m[2][0] === "y" ? 12 : 1);
  return months <= 1 ? "1mo" : months <= 3 ? "3mo" : months <= 6 ? "6mo" : months <= 12 ? "1y" : "5y";
}

function parseAmount(tok) {
  const s = String(tok || "").toLowerCase().replace(/[₹,\s]/g, "");
  const m = s.match(/^(\d+(?:\.\d+)?)(k|l|lakh|cr)?$/);
  if (!m) return null;
  const mult = { k: 1e3, l: 1e5, lakh: 1e5, cr: 1e7 }[m[2]] || 1;
  return Math.round(parseFloat(m[1]) * mult);
}

/** Is this text a slash command? Any "/word" is: an unknown one gets the guide. */
export function isCommand(text) {
  return /^\/[a-z]+(\s|$)/i.test(String(text || "").trim());
}

/** Plain-text guide (what the AI and share links read; the card shows the rest). */
export function helpText() {
  return L("Commands answer from StockSaathi's own data, instantly:\n", "Commands StockSaathi ke apne data se turant jawab dete hain:\n") +
    COMMANDS.filter((c) => c.cmd !== "/help").map((c) => `- **${c.cmd}** ${c.args}: ${hi() ? c.hintHi : c.hint}. ${L("Try", "Jaise")} \`${c.example}\``).join("\n");
}

async function realBars(sym, range, atLeast = 2) {
  const h = await getHistory(sym, range, interval(range));
  if (!["yahoo", "nse_eod"].includes(h?.source) || !Array.isArray(h.ohlc)) return null;
  const bars = h.ohlc.filter((b) => b && b.c > 0 && b.t);
  return bars.length >= atLeast ? bars : null;
}

/**
 * Run a command. Returns { text, card } for the assistant message, or
 * { text, next } with choices to tap when something is missing, or
 * { text: null, ask } to hand the question to Saathi.
 */
export async function runCommand(raw) {
  const parts = String(raw || "").trim().split(/\s+/);
  const cmd = parts[0].toLowerCase();
  const args = parts.slice(1);
  if (args.length) { try { await ensureUniverseLoaded(); } catch { /* the well-known names still resolve */ } }

  if (cmd === "/help") return { card: { type: "help" }, text: helpText() };

  if (cmd === "/chart") {
    const tok = args.find((a) => /^\d+\s*(d|days?|w|wks?|weeks?|m|mo|months?|y|yrs?|years?)$/i.test(a));
    const said = args.filter((a) => a !== tok).join(" ");
    const sym = resolveSymbol(said);
    if (!sym) {
      if (!named(said)) return askWhich(cmd, "6m");
      return companyNamed(said, getAllInstruments()).choices ? askWhich(cmd, tok || "6m", said) : { text: null, ask: `Show me the price chart of ${said}${tok ? ` for ${tok}` : ""}.` };
    }
    // Shorter than a month ("1d", "1w"): the chart has daily bars only, so
    // show a month and say so rather than silently drawing 3 months.
    const short = tok && /^\d+\s*(d|day|days|w|wk|week|weeks)$/i.test(tok);
    const range = short ? "1mo" : parseRange(tok);
    const bars = await realBars(sym, range);
    const only = bars ? null : (await realBars(sym, range, 1))?.[0];
    if (only) return { text: L(`${sym} is newly listed. There is one day of prices so far (${rs(only.c)} on ${day(only.t)}), and a line needs two.`, `${sym} abhi list hua hai. Ab tak ek hi din ka price hai (${day(only.t)} ko ${rs(only.c)}), line ke liye do din chahiye.`) };
    if (!bars) return { text: L(`I couldn't load a real price history for ${sym} right now. Try again in a minute.`, `${sym} ki asli price history abhi load nahi hui. Ek minute baad try karo.`) };
    const f = bars[0], l = bars.at(-1);
    const note = short ? L("Charts here use daily closes, so the shortest view is 1 month. ", "Yahan chart daily closing price se bante hain, isliye sabse chhota view 1 mahina hai. ") : "";
    return {
      card: note ? { type: "chart", sym, range, note: true } : { type: "chart", sym, range },
      text: note + L(`${sym} over ${RANGE_LABEL[range]}: ${rs(f.c)} on ${day(f.t)} to ${rs(l.c)} on ${day(l.t)} (${pct((l.c - f.c) / f.c * 100)}).`,
        `${sym}, pichhle ${RANGE_HI[range]}: ${day(f.t)} ko ${rs(f.c)}, ${day(l.t)} ko ${rs(l.c)} (${pct((l.c - f.c) / f.c * 100)}).`),
    };
  }

  if (cmd === "/compare") {
    const rangeTok = args.find((a) => /^\d+\s*(m|mo|months?|y|yrs?|years?)$/i.test(a));
    const names = args.filter((a) => a !== rangeTok && !/^(vs\.?|and|with|or|,|&)$/i.test(a)).map((a) => a.replace(/,$/, ""));
    let a = null, b = null;
    // "/compare hdfc bank vs icici bank": the split where both halves are companies.
    const mid = args.findIndex((x) => /^(vs\.?|and|with|or|&)$/i.test(x));
    for (const i of mid > 0 ? [mid] : names.map((_, n) => n).slice(1)) {
      a = resolveSymbol(names.slice(0, i).join(" ")); b = resolveSymbol(names.slice(i).join(" "));
      if (a && b) break;
    }
    if (!a || !b || a === b) {
      if (names.length >= 2 && named(names.join(" ")) && a !== b) return { text: null, ask: `Compare ${names.join(" ")}.` };
      if (names.length === 1) a = resolveSymbol(names[0]);
      const one = a || b;
      return {
        text: L("Which two stocks? Tap a pair, or type two names, like `/compare Infosys TCS 1y`.", "Kaunse do stocks? Ek pair pe tap karo, ya do naam likho, jaise `/compare Infosys TCS 1y`."),
        next: a || b ? ["TCS", "HDFCBANK", "NIFTYBEES"].filter((s) => s !== one).map((s) => `/compare ${one} ${s} 1y`) : ["/compare INFY TCS 1y", "/compare HDFCBANK ICICIBANK 1y", "/compare RELIANCE NIFTYBEES 1y"],
      };
    }
    const range = parseRange(rangeTok, "1y");
    const [ba, bb] = await Promise.all([realBars(a, range), realBars(b, range)]);
    if (!ba || !bb) return { text: L(`I couldn't load real price history for ${!ba ? a : b} right now.`, `${!ba ? a : b} ki asli price history abhi load nahi hui.`) };
    const ca = (ba.at(-1).c - ba[0].c) / ba[0].c * 100, cb = (bb.at(-1).c - bb[0].c) / bb[0].c * 100;
    return {
      card: { type: "compare", syms: [a, b], range },
      text: L(`Over ${RANGE_LABEL[range]}: ${a} ${pct(ca)}, ${b} ${pct(cb)}. Both start at 0% so the lines compare growth, not price.`,
        `Pichhle ${RANGE_HI[range]}: ${a} ${pct(ca)}, ${b} ${pct(cb)}. Dono 0% se shuru hote hain, toh lines growth compare karti hain, price nahi.`),
    };
  }

  if (cmd === "/whatif") {
    const amtTok = args.find((x) => parseAmount(x) != null && !/^\d+\s*(m|y|mo|yr)$/i.test(x));
    const perTok = args.find((x) => /^\d+\s*[a-z]+$/i.test(x) && x !== amtTok);
    const said = args.filter((x) => x !== amtTok && x !== perTok).join(" ");
    const sym = resolveSymbol(said);
    const amount = parseAmount(amtTok) || 10000;
    if (!sym) {
      const rest = `${amount} ${perTok || "3y"}`;
      if (!named(said)) return askWhich(cmd, rest);
      return companyNamed(said, getAllInstruments()).choices ? askWhich(cmd, rest, said) : { text: null, ask: `If I had put ${rs0(amount)} into ${said} ${perTok || "3y"} ago, what would it be worth today?` };
    }
    const yrs = Math.max(1, Math.min(5, parseInt(perTok || "1y", 10) || 1));
    const unit = /m/i.test(perTok || "") && !/y/i.test(perTok || "") ? "m" : "y";
    const range = unit === "m" ? parseRange(perTok, "1y") : (yrs >= 2 ? "5y" : "1y");
    const [bars, nifty] = await Promise.all([realBars(sym, range), realBars("NIFTYBEES", range)]);
    if (!bars) return { text: L(`I couldn't load real price history for ${sym} right now.`, `${sym} ki asli price history abhi load nahi hui.`) };
    // From `yrs` years ago (5y range is weekly bars; pick the first bar at or after the date).
    const fromT = unit === "y" ? Date.now() - yrs * 365.25 * 864e5 : bars[0].t;
    const startBar = (bs) => bs?.find((b) => b.t >= fromT) || bs?.[0];
    const s0 = startBar(bars), s1 = bars.at(-1);
    const years = Math.max((s1.t - s0.t) / (365.25 * 864e5), 1 / 12);
    const value = amount * s1.c / s0.c;
    const n0 = startBar(nifty), niftyValue = nifty ? amount * nifty.at(-1).c / n0.c : null;
    const fdValue = amount * Math.pow(1.07, years);
    const card = { type: "whatif", sym, amount, from: s0.t, to: s1.t, p0: s0.c, p1: s1.c, value, niftyValue, fdValue, years };
    return {
      card,
      text: L(`${rs0(amount)} in ${sym} on ${day(s0.t)} would be ${rs0(value)} on ${day(s1.t)} (${pct((value / amount - 1) * 100)}).` +
        (niftyValue ? ` The same in a Nifty 50 fund: ${rs0(niftyValue)}.` : "") +
        ` In a 7% fixed deposit: ${rs0(fdValue)}. Past returns don't predict future ones.`,
        `${day(s0.t)} ko ${sym} mein ${rs0(amount)} lagaye hote toh ${day(s1.t)} ko ${rs0(value)} hote (${pct((value / amount - 1) * 100)}).` +
        (niftyValue ? ` Nifty 50 fund mein: ${rs0(niftyValue)}.` : "") +
        ` 7% FD mein: ${rs0(fdValue)}. Purane returns aage ki guarantee nahi hain.`),
    };
  }

  if (cmd === "/portfolio") {
    const st = getState();
    const hs = Object.entries(st.holdings || {});
    if (!hs.length) return { text: L(`You hold no stocks yet. Cash: ${rs(st.portfolio?.cashPaise || 0)}.`, `Abhi koi stock nahi hai. Cash: ${rs(st.portfolio?.cashPaise || 0)}.`) };
    // Prices the app already has come back at once; a slow feed is not
    // waited on for more than 4 s (unpriced rows show "—", never a guess).
    await Promise.race([
      getQuoteBatch(hs.map(([s]) => s)).catch(() => ({})),
      new Promise((r) => setTimeout(() => r({}), 4000)),
    ]);
    // The same price and the same total as the portfolio page: the newest
    // real price the app has (old is still real), a fund's NAV, else none.
    const rows = hs.map(([sym, h]) => {
      const px = getRealPricePaise(sym);   // never an invented price
      const value = px != null ? h.qty * px : null;
      return { sym, qty: h.qty, avg: h.avgCostPaise, px, value, pl: px != null ? (px - h.avgCostPaise) * h.qty : null };
    }).sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
    const invested = rows.reduce((n, r) => n + (r.value ?? 0), 0);
    const pl = rows.reduce((n, r) => n + (r.pl ?? 0), 0);
    const cash = st.portfolio?.cashPaise || 0;
    const reserved = getReservedCashPaise(st);
    // Holdings with no price at all count at what was paid, as on the page.
    const atCost = rows.reduce((n, r) => n + (r.px == null ? r.qty * (r.avg || 0) : 0), 0);
    const total = getPortfolioValue(st);
    const missing = rows.filter((r) => r.px == null).map((r) => r.sym);
    const onWay = pricesOnWay(st);
    const card = { type: "portfolio", at: Date.now(), cash, invested, pl, missing, total, reserved, onWay, rows: rows.slice(0, 8) };
    if (onWay.length) return {
      card,
      text: L(`Portfolio: the number of shares of ${onWay.join(", ")} has changed, and the first new price is on its way. Your total comes with it. Cash: ${rs(cash)}.`,
        `Portfolio: ${onWay.join(", ")} ke shares ki ginti badli hai, naya price aa raha hai. Total uske saath aayega. Cash: ${rs(cash)}.`),
    };
    const extra = (en) => [
      missing.length ? (en ? `${rs(atCost)} at cost for ${missing.length} with no price yet` : `${rs(atCost)} cost par, ${missing.length} ka price nahi mila`) : "",
      reserved > 0 ? (en ? `${rs(reserved)} held for pending orders` : `${rs(reserved)} pending orders ke liye rakha`) : "",
    ].filter(Boolean).map((s) => `, ${s}`).join("");
    return {
      card,
      text: missing.length === rows.length
        ? L(`Portfolio: ${rows.length} holding${rows.length === 1 ? "" : "s"} and ${rs(cash)} cash. Live prices weren't available just now, so no value is shown.`,
            `Portfolio: ${rows.length} holdings aur ${rs(cash)} cash. Live price abhi nahi mila, isliye value nahi dikha rahe.`)
        : L(`Portfolio: ${rs(total)} total (${rs(invested)} in ${rows.length - missing.length} priced holding${rows.length - missing.length === 1 ? "" : "s"}${extra(true)}, ${rs(cash)} cash). On paper ${pl >= 0 ? "profit" : "loss"}: ${rs(Math.abs(pl))}.` +
            (missing.length ? ` No live price for ${missing.join(", ")}.` : ""),
            `Portfolio: kul ${rs(total)} (${rs(invested)} stocks mein${extra(false)}, ${rs(cash)} cash). On paper ${pl >= 0 ? "profit" : "loss"}: ${rs(Math.abs(pl))}.` +
            (missing.length ? ` ${missing.join(", ")} ka live price nahi mila.` : "")),
    };
  }

  if (cmd === "/explain") {
    const term = args.join(" ").trim();
    if (!term) {
      return {
        text: L("Which word? Tap one, or type any money word after /explain.", "Kaunsa word? Ek pe tap karo, ya /explain ke baad koi bhi word likho."),
        next: ["/explain P/E", "/explain market cap", "/explain dividend"],
      };
    }
    const lang = getState()?.settings?.hinglish ? "hi" : "en";
    const def = glossaryLookup(term, lang);
    if (!def) return { text: null, ask: `Explain "${term}" in simple words for a teenager.` };
    return { card: { type: "explain", term, def }, text: `${term}: ${def}` };
  }
  return { card: { type: "help", unknown: cmd }, text: L(`There's no ${cmd} command. `, `${cmd} naam ka koi command nahi hai. `) + helpText() };
}

// ---- Rendering ---------------------------------------------------------------

/** Placeholder markup; hydrateCards() draws into it. */
// Who built StockSaathi (owner-approved 24 Nov 2026). Every link and contact
// lives here, so the model never types one.
const ABOUT_ICONS = {
  linkedin: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M4.98 3.5A2.5 2.5 0 1 1 5 8.5a2.5 2.5 0 0 1-.02-5zM3 9.75h4V21H3zM9.5 9.75h3.83v1.54h.05c.53-1 1.84-2.06 3.79-2.06 4.05 0 4.8 2.67 4.8 6.13V21h-4v-4.98c0-1.19-.02-2.72-1.66-2.72-1.66 0-1.91 1.3-1.91 2.63V21h-4z"/></svg>',
  x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M17.75 3h3.07l-6.71 7.67L22 21h-6.18l-4.84-6.33L5.45 21H2.37l7.18-8.2L2 3h6.34l4.37 5.78zm-1.08 16.18h1.7L7.4 4.73H5.58z"/></svg>',
  web: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.7" d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm-9 9h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/></svg>',
  ig: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="5" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="17.3" cy="6.7" r="1.1" fill="currentColor"/></svg>',
  mail: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M4 7l8 6 8-6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>',
};
function aboutLink(href, icon, label) {
  const ext = href.startsWith("http");
  return `<a class="ss-about-link" href="${esc(href)}"${ext ? ' target="_blank" rel="noopener"' : ""}>${ABOUT_ICONS[icon]}<span>${esc(label)}</span></a>`;
}
// One line of the contact list: what the address is for, then the address in
// full (readable and copyable, not hidden behind a short label).
function aboutMail(purpose, addr) {
  return `<div class="ss-about-row"><dt>${esc(purpose)}</dt><dd><a class="ss-about-link" href="mailto:${esc(addr)}"><span>${esc(addr)}</span></a></dd></div>`;
}
// Redesign 24 Nov 2026 (owner: the old card looked machine-made). No initials
// in gradient circles, no pills, no tinted quote box, nothing that animates on
// load. The founder's own words lead, set as text; the two people sit side by
// side; the contact list says what each address is for.
function aboutHtml() {
  return `<div class="ss-card ss-card-about">
    <blockquote class="ss-about-quote">“I kept seeing people my age invest blindly, chasing tips and hype without understanding what they were buying.”</blockquote>
    <div class="ss-about-people">
      <div class="ss-about-person">
        <div class="ss-about-name">Ali Arbab</div>
        <div class="ss-about-role">${L("Founder and developer. Launched StockSaathi on 19 Apr 2026.", "Founder aur developer. StockSaathi 19 Apr 2026 ko launch kiya.")}</div>
        <div class="ss-about-links">
          ${aboutLink("https://www.linkedin.com/in/thealiarbab", "linkedin", "LinkedIn")}
          ${aboutLink("https://x.com/thealiarbab", "x", "@thealiarbab")}
          ${aboutLink("https://aliarbab2009.com", "web", "aliarbab2009.com")}
        </div>
      </div>
      <div class="ss-about-person">
        <div class="ss-about-name">Devansh Singh Chauhan</div>
        <div class="ss-about-role">${L("Brand ambassador for students and schools.", "Students aur schools ke liye brand ambassador.")}</div>
        <div class="ss-about-links">
          ${aboutLink("https://www.instagram.com/devaanshh.04/", "ig", "@devaanshh.04")}
        </div>
      </div>
    </div>
    <dl class="ss-about-dir">
      ${aboutMail(L("Schools, business and press", "Schools, business aur press"), "business@stocksaathi.co.in")}
      ${aboutMail(L("The brand ambassador", "Brand ambassador"), "ambassador@stocksaathi.co.in")}
      ${aboutMail(L("Something is not working", "Kuch kaam nahi kar raha"), "grievance@stocksaathi.co.in")}
      <div class="ss-about-row"><dt>${L("Follow StockSaathi", "StockSaathi ko follow karein")}</dt><dd class="ss-about-follow">
        ${aboutLink("https://www.instagram.com/stocksaathi.co.in/", "ig", "@stocksaathi.co.in")}
        ${aboutLink("https://x.com/stocksaathicoin", "x", "@stocksaathicoin")}
      </dd></div>
    </dl>
  </div>`;
}

export function cardHtml(card) {
  if (!card?.type) return "";
  const data = esc(JSON.stringify(card));
  if (card.type === "help") return guideHtml(card);
  if (card.type === "explain") {
    return `<div class="ss-card ss-card-explain"><div class="ss-card-kicker">${L("Explained", "Matlab")}</div><div class="ss-card-title">${esc(card.term)}</div><p>${esc(card.def)}</p>
      <button type="button" class="ss-card-btn" data-card-ask="${esc(`Explain ${card.term} with an Indian stock example`)}">${L("Go deeper with Saathi", "Saathi se aur samjho")}</button></div>`;
  }
  if (card.type === "whatif") return whatifHtml(card);
  if (card.type === "portfolio") return portfolioHtml(card);
  if (card.type === "holdings") return holdingsHtml(card);
  if (card.type === "journey") return journeyHtml(card);
  if (card.type === "bars") return barsHtml(card);
  if (card.type === "activity") return activityHtml(card);
  if (card.type === "about") return aboutHtml();
  if (card.type === "table") return tableHtml(card);
  return `<div class="ss-card ss-card-chart" data-card="${data}"><div class="ss-card-loading">${L("Loading chart…", "Chart load ho raha hai…")}</div></div>`;
}

/**
 * The command guide: what each command does, with a tap-to-run example. Shown
 * for /help, for an unknown "/word", and on an empty chat. Buttons carry
 * data-card-run (sends the example) or data-card-fill (puts it in the box).
 */
/** The empty chat's version: one row of commands, each a tap away. */
export function guideCompactHtml() {
  const chips = COMMANDS.filter((c) => c.cmd !== "/help").map((c) =>
    `<button type="button" class="ss-gc-chip" data-card-fill="${esc(c.cmd + (c.args ? " " : ""))}" title="${esc(hi() ? c.whatHi : c.what)}"><code>${esc(c.cmd)}</code><span>${esc(hi() ? c.hintHi : c.hint)}</span></button>`).join("");
  return `<div class="ss-guide-compact">
    <div class="ss-gc-head"><span>${L("Type / for tools with real market data", "/ likho: asli market data wale tools")}</span>
      <button type="button" class="ss-gc-more" data-open-guide>${L("What each does", "Har ek kya karta hai")}</button></div>
    <div class="ss-gc-chips">${chips}</div>
  </div>`;
}

// "SYMBOL [1m|3m|6m|1y|5y]" reads as "SYMBOL 6m": the example's own range.
function argsShort(c) {
  return c.args.replace(/\[[^\]]*\]|PERIOD/, String(c.example || "").split(" ").pop());
}
export function guideHtml(card = {}) {
  const rows = COMMANDS.filter((c) => c.cmd !== "/help").map((c) => `
    <div class="ss-guide-row">
      <div class="ss-guide-main"><code>${esc(c.cmd)}${isUi2() && c.args ? ` <small>${esc(argsShort(c))}</small>` : ""}</code><span>${esc(hi() ? c.whatHi : c.what)}</span></div>
      <div class="ss-guide-acts">
        <button type="button" class="ss-card-btn is-primary" data-card-run="${esc(c.example)}">${esc(c.example)}</button>
        ${c.args ? `<button type="button" class="ss-card-btn" data-card-fill="${esc(c.cmd + " ")}">${L("Type my own", "Khud likho")}</button>` : ""}
      </div>
    </div>`).join("");
  return `<div class="ss-card ss-card-guide">
    <div class="ss-card-kicker">${card.unknown ? esc(L(`${card.unknown} isn't a command`, `${card.unknown} command nahi hai`)) : L("Saathi's tools", "Saathi ke tools")}</div>
    ${isUi2() ? `<p class="ss-guide-sub">${L("These tools read exchange prices and your own portfolio. You can also ask in your own words.", "Yeh tools exchange ke prices aur tumhara portfolio padhte hain. Apne shabdon mein bhi puch sakte ho.")}</p>` : `<div class="ss-card-title">${L("Type / for real market data, instantly", "/ likho aur asli market data turant pao")}</div>
    <p class="ss-guide-sub">${L("No AI guesswork: these answer from exchange prices and your own portfolio. Or just ask in your own words.", "Koi AI andaaza nahi: yeh exchange ke prices aur tumhare portfolio se jawab dete hain. Ya seedha apne shabdon mein pucho.")}</p>`}
    ${rows}
  </div>`;
}

function whatifHtml(c) {
  const best = Math.max(c.value, c.niftyValue || 0, c.fdValue);
  const bar = (label, v, cls) => `<div class="ss-wi-row ${cls}"><span>${esc(label)}</span><div class="ss-wi-bar"><i style="width:${Math.max(4, v / best * 100).toFixed(1)}%"></i></div><b>${rs0(v)}</b></div>`;
  const ret = (c.value / c.amount - 1) * 100;
  return `<div class="ss-card ss-card-whatif">
    <div class="ss-card-kicker">${L("What if", "Agar")}</div>
    <div class="ss-card-title">${rs0(c.amount)} in ${esc(c.sym)} on ${esc(day(c.from))}</div>
    <div class="ss-wi-big ${ret >= 0 ? "up" : "down"}">${rs0(c.value)} <small>${pct(ret)}</small></div>
    ${bar(c.sym, c.value, "is-main")}
    ${c.niftyValue ? bar("Nifty 50 fund", c.niftyValue, "") : ""}
    ${bar(L("7% fixed deposit", "7% FD"), c.fdValue, "")}
    <p class="ss-card-foot">${L(`Bought at ${rs(c.p0)}, worth ${rs(c.p1)} on ${esc(day(c.to))}. Past returns don't predict future ones.`, `${rs(c.p0)} pe kharida, ${esc(day(c.to))} ko ${rs(c.p1)}. Purane returns aage ki guarantee nahi.`)}</p>
    <div class="ss-card-actions"><a class="ss-card-btn" href="/stocks/${encodeURIComponent(c.sym)}">${L("Open", "Kholo")} ${esc(c.sym)}</a>
      <button type="button" class="ss-card-btn" data-card-ask="${esc(`How did ${c.sym} do against the Nifty over the last ${RANGE_LABEL[c.range] || "3 months"}?`)}">${L("Against the Nifty?", "Nifty ke saamne?")}</button></div>
  </div>`;
}

function portfolioHtml(c) {
  // c.total: the portfolio page's figure (cards saved before 2 Dec 2026 lack it).
  const total = Number.isFinite(c.total) ? c.total : c.invested + c.cash;
  const rows = (c.rows || []).map((r) => `<div class="ss-pf-row"><a href="/stocks/${encodeURIComponent(r.sym)}">${esc(r.sym)}</a>
      <div class="ss-wi-bar"><i style="width:${r.value && total ? Math.max(3, r.value / total * 100).toFixed(1) : 0}%"></i></div>
      <span class="${(r.pl ?? 0) >= 0 ? "up" : "down"}">${r.pl == null ? "—" : (r.pl >= 0 ? "+" : "−") + rs(Math.abs(r.pl))}</span></div>`).join("");
  return `<div class="ss-card ss-card-portfolio">
    <div class="ss-card-kicker">Portfolio · ${esc(new Date(c.at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }))}</div>
    ${(c.onWay || []).length
      ? `<div class="ss-card-title">${PRICE_ON_ITS_WAY}</div><div class="ss-pf-sub">${esc(c.onWay.join(", "))} · ${rs(c.cash)} cash</div>`
      : (c.missing || []).length === (c.rows || []).length && (c.rows || []).length
      ? `<div class="ss-card-title">${rs(c.cash)} cash</div><div class="ss-pf-sub">${L("Live prices weren't available just now, so holdings show no value. Try again in a minute.", "Live price abhi nahi mila, isliye holdings ki value nahi dikh rahi. Ek minute baad try karo.")}</div>`
      : `<div class="ss-card-title">${rs(total)}</div>
    <div class="ss-pf-sub">${rs(c.invested)} ${L("invested", "laga hai")} · ${rs(c.cash)} cash · <span class="${c.pl >= 0 ? "up" : "down"}">${c.pl >= 0 ? "+" : "−"}${rs(Math.abs(c.pl))} on paper</span>${(c.missing || []).length ? ` · ${L("no price yet for", "price nahi mila:")} ${esc(c.missing.join(", "))}` : ""}</div>`}
    ${rows}
    <div class="ss-card-actions"><a class="ss-card-btn" href="/portfolio">${L("Open portfolio", "Portfolio kholo")}</a>
      <button type="button" class="ss-card-btn" data-card-ask="How diversified is my portfolio, and what's my biggest risk?">${L("Ask about my mix", "Mera mix kaisa hai?")}</button></div>
  </div>`;
}

// ---- Interactive chart --------------------------------------------------------

const PAD = { l: 8, r: 56, t: 12, b: 22 };

function sma(vals, n) {
  return vals.map((_, i) => (i + 1 >= n ? vals.slice(i + 1 - n, i + 1).reduce((a, b) => a + b, 0) / n : null));
}

function pathOf(vals, x, y) {
  let d = "", pen = false;
  vals.forEach((v, i) => {
    if (v == null) { pen = false; return; }
    d += (pen ? "L" : "M") + x(i).toFixed(1) + "," + y(v).toFixed(1);
    pen = true;
  });
  return d;
}

const _drawnCharts = new Set();
async function drawChart(el) {
  let card;
  try { card = JSON.parse(el.dataset.card); } catch { return; }
  const range = el.dataset.range || card.range || "3mo";
  const syms = card.type === "compare" ? card.syms : [card.sym];
  const show = { s20: el.dataset.s20 === "1", s50: el.dataset.s50 === "1" };
  const series = await Promise.all(syms.map((s) => realBars(s, range)));
  if (!el.isConnected) return;
  if (series.some((s) => !s)) { el.innerHTML = `<div class="ss-card-loading">${L(`Couldn't load real prices for ${esc(syms.join(" / "))} right now.`, `${esc(syms.join(" / "))} ke asli prices abhi load nahi hue.`)}</div>`; return; }

  const isCompare = series.length > 1;
  const base = series[0];
  const n = base.length;
  // Compare: % from the first bar, aligned by index from the end.
  const vals = series.map((bars) => {
    const last = bars.slice(-n);
    return isCompare ? last.map((b) => (b.c - last[0].c) / last[0].c * 100) : last.map((b) => b.c / 100);
  });
  const extra = [];
  if (!isCompare && show.s20) extra.push({ v: sma(vals[0], 20), cls: "is-sma20" });
  if (!isCompare && show.s50) extra.push({ v: sma(vals[0], 50), cls: "is-sma50" });
  const all = [...vals.flat(), ...extra.flatMap((e) => e.v.filter((x) => x != null))];
  let lo = Math.min(...all), hi = Math.max(...all);
  const padv = (hi - lo) * 0.08 || 1; lo -= padv; hi += padv;
  // Drawn at the card's own width. At a fixed 640 a phone shrank it to half
  // size, and the prices beside the line came out 5 px tall.
  const box = el.clientWidth ? el.clientWidth - 32 : 640;
  const W = Math.max(260, Math.min(640, box)), H = W < 480 ? 180 : 220;
  const x = (i) => PAD.l + i / Math.max(1, n - 1) * (W - PAD.l - PAD.r);
  const y = (v) => PAD.t + (1 - (v - lo) / (hi - lo)) * (H - PAD.t - PAD.b);
  const chg = isCompare ? null : (vals[0].at(-1) - vals[0][0]) / vals[0][0] * 100;
  const up = isCompare ? true : chg >= 0;
  const fmtV = (v) => isCompare ? pct(v) : "₹" + v.toLocaleString("en-IN", { maximumFractionDigits: 2 });
  const ticks = [lo + padv, (lo + hi) / 2, hi - padv];
  // Over what: beside "it fell today" a bare +2.84% read as today's move. A share listed last week has no 3 months.
  const short = Date.now() - base[0].t < 0.8 * { "1mo": 30, "3mo": 91, "6mo": 182, "1y": 365, "5y": 1826 }[range] * 864e5;
  const over = short ? L(`since ${day(base[0].t)}`, `${day(base[0].t)} se`) : L(`in ${RANGE_LABEL[range]}`, `${RANGE_HI[range]} mein`);
  const head = isCompare
    ? syms.map((s, k) => `<span class="ss-ch-key k${k}"><i></i>${esc(s)} ${pct(vals[k].at(-1))}</span>`).join("")
    : `<strong>${esc(syms[0])}</strong><b>₹${vals[0].at(-1).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b><span class="${up ? "up" : "down"}">${pct(chg)} ${over}</span>`;
  const btn = (r, label) => `<button type="button" data-ch-range="${r}" aria-pressed="${r === range}">${label}</button>`;
  const tog = (k, label) => `<button type="button" data-ch-toggle="${k}" aria-pressed="${show[k]}">${label}</button>`;

  el.classList.toggle("is-down", !up);
  // The line draws in from the left the first time this chart (or a new
  // range) appears; a re-render of the chat does not replay it.
  const drawKey = `${el.closest("[data-i]")?.dataset.i || ""}|${el.dataset.card}|${range}`;
  el.classList.toggle("is-drawing", !_drawnCharts.has(drawKey));
  _drawnCharts.add(drawKey);
  el.innerHTML = `
    <div class="ss-ch-head">${head}</div>
    ${card.note ? `<p class="ss-ch-note">${L("Daily closes only, so 1 month is the shortest view.", "Sirf daily closing price, isliye 1 mahina sabse chhota view hai.")}</p>` : ""}
    <div class="ss-ch-tools">
      <div class="ss-ch-seg" role="group" aria-label="Time range">${btn("1mo", "1M")}${btn("3mo", "3M")}${btn("6mo", "6M")}${btn("1y", "1Y")}${btn("5y", "5Y")}</div>
      ${isCompare ? "" : `<div class="ss-ch-seg" role="group" aria-label="Averages">${tog("s20", L("20-day avg", "20-din avg"))}${tog("s50", L("50-day avg", "50-din avg"))}</div>`}
    </div>
    <div class="ss-ch-plot">
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(syms.join(" vs ") + ", " + RANGE_LABEL[range])}">
        ${ticks.map((t) => `<line class="ss-ch-grid" x1="${PAD.l}" x2="${W - PAD.r}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}"/><text class="ss-ch-axis" x="${W - PAD.r + 6}" y="${(y(t) + 4).toFixed(1)}">${esc(isCompare ? Math.round(t) + "%" : Math.round(t).toLocaleString("en-IN"))}</text>`).join("")}
        ${isCompare ? `<line class="ss-ch-zero" x1="${PAD.l}" x2="${W - PAD.r}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}"/>` : `<path class="ss-ch-area" d="${pathOf(vals[0], x, y)} L${x(n - 1).toFixed(1)},${H - PAD.b} L${x(0).toFixed(1)},${H - PAD.b} Z"/>`}
        ${extra.map((e) => `<path class="ss-ch-line ${e.cls}" d="${pathOf(e.v, x, y)}"/>`).join("")}
        ${vals.map((v, k) => `<path class="ss-ch-line k${k}" d="${pathOf(v, x, y)}"/>`).join("")}
        <text class="ss-ch-axis" x="${PAD.l}" y="${H - 6}">${esc(day(base.slice(-n)[0].t))}</text>
        <text class="ss-ch-axis" x="${W - PAD.r}" y="${H - 6}" text-anchor="end">${esc(day(base.at(-1).t))}</text>
        <line class="ss-ch-cross" x1="0" x2="0" y1="${PAD.t}" y2="${H - PAD.b}" visibility="hidden"/>
      </svg>
      <div class="ss-ch-tip" hidden></div>
    </div>
    <div class="ss-card-actions">
      ${syms.map((s) => `<a class="ss-card-btn" href="/stocks/${encodeURIComponent(s)}">${L("Open", "Kholo")} ${esc(s)}</a>`).join("")}
      <button type="button" class="ss-card-btn" data-card-ask="${esc(isCompare ? `Compare how ${syms[0]} and ${syms[1]} moved over the last ${RANGE_LABEL[range]}, and how their size, P/E and profit margins differ` : `Read the ${RANGE_LABEL[range].replace(/s$/, "")} chart of ${syms[0]}`)}">${isCompare ? L("Ask what's different", "Fark kyun? Pucho") : L("Explain this chart", "Chart samjhao")}</button>
    </div>`;

  // Crosshair + tooltip.
  const svg = el.querySelector("svg"), tip = el.querySelector(".ss-ch-tip"), cross = el.querySelector(".ss-ch-cross");
  const bars = base.slice(-n);
  const move = (clientX) => {
    const r = svg.getBoundingClientRect();
    const sx = (clientX - r.left) / r.width * W;
    const i = Math.max(0, Math.min(n - 1, Math.round((sx - PAD.l) / (W - PAD.l - PAD.r) * (n - 1))));
    cross.setAttribute("x1", x(i)); cross.setAttribute("x2", x(i)); cross.setAttribute("visibility", "visible");
    tip.hidden = false;
    tip.innerHTML = `<b>${esc(day(bars[i].t))}</b>` + vals.map((v, k) => `<span class="k${k}">${esc(syms[k])} ${fmtV(v[i])}</span>`).join("") +
      (!isCompare ? `<span>${pct((vals[0][i] - vals[0][0]) / vals[0][0] * 100)} ${L("from start", "shuru se")}</span>` : "");
    tip.style.left = Math.min(r.width - 150, Math.max(0, x(i) / W * r.width - 60)) + "px";
  };
  svg.addEventListener("pointermove", (e) => move(e.clientX));
  svg.addEventListener("pointerdown", (e) => move(e.clientX));
  svg.addEventListener("pointerleave", () => { tip.hidden = true; cross.setAttribute("visibility", "hidden"); });
}

// Journey chart: moving a finger or the mouse across it reads out that day.
function journeyScrub(wrap, clientX) {
  const cardEl = wrap.closest(".ss-card-journey");
  if (!cardEl) return;
  if (wrap._src !== cardEl.dataset.card) {
    try { wrap._pts = JSON.parse(cardEl.dataset.card).pts || []; } catch { wrap._pts = []; }
    wrap._src = cardEl.dataset.card;
  }
  const pts = wrap._pts;
  if (pts.length < 3) return;
  const box = wrap.getBoundingClientRect();
  if (!(box.width > 0)) return;
  const t0 = pts[0][0], t1 = pts[pts.length - 1][0];
  const t = t0 + Math.min(1, Math.max(0, (clientX - box.left) / box.width)) * (t1 - t0);
  let p = pts[0];
  for (const q of pts) if (Math.abs(q[0] - t) < Math.abs(p[0] - t)) p = q;
  // The same scale journeyHtml drew with (viewBox 600 x 170, 14 above, 10 below).
  const hasRoute = pts.every((q) => Number.isFinite(q[2]));
  const vs = pts.flatMap((q) => (hasRoute ? [q[1], q[2]] : [q[1]]));
  const vMin = Math.min(...vs), vMax = Math.max(...vs);
  const yf = vMax === vMin ? 0.5 : (14 + (1 - (p[1] - vMin) / (vMax - vMin)) * (170 - 24)) / 170;
  const px = t1 === t0 ? 0 : ((p[0] - t0) / (t1 - t0)) * box.width;
  const x = wrap.querySelector(".ss-jr-x"), pt = wrap.querySelector(".ss-jr-pt"), tip = wrap.querySelector(".ss-jr-tip");
  if (!x || !pt || !tip) return;
  const day = new Date(p[0]).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "2-digit" });
  tip.innerHTML = `<b>₹${num2(p[1])}</b><i>${esc(day)}</i>${hasRoute ? `<i>${L("Nifty 50 route", "Nifty 50 raasta")} ₹${num2(p[2])}</i>` : ""}`;
  x.hidden = pt.hidden = tip.hidden = false;
  x.style.transform = `translateX(${px.toFixed(1)}px)`;
  pt.style.transform = `translate(${px.toFixed(1)}px, ${(yf * box.height).toFixed(1)}px)`;
  // Beside the hairline, on whichever side has the room.
  const right = px + 12 + tip.offsetWidth <= box.width;
  tip.style.left = `${(right ? px + 12 : Math.max(0, px - 12 - tip.offsetWidth)).toFixed(1)}px`;
  // Keep the label off the line: below the chart's middle when the point is high.
  tip.classList.toggle("is-low", yf < 0.45);
}
function journeyScrubEnd(wrap) {
  wrap.querySelectorAll(".ss-jr-x, .ss-jr-pt, .ss-jr-tip").forEach((el) => { el.hidden = true; });
}

// A fresh card's total counts from what was put in to what it is worth now.
function runCounts(root) {
  const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  root.querySelectorAll(".ss-card.is-fresh [data-count-to]:not([data-counted])").forEach((el) => {
    el.dataset.counted = "1";
    const from = Number(el.dataset.countFrom), to = Number(el.dataset.countTo);
    if (still || !Number.isFinite(from) || !Number.isFinite(to) || from === to || typeof requestAnimationFrame !== "function") return;
    const t0 = performance.now() + 320, dur = 780;
    const tick = (now) => {
      if (!el.isConnected) return;
      const k = Math.min(1, Math.max(0, (now - t0) / dur)), e = 1 - Math.pow(1 - k, 3);
      el.textContent = `₹${num2(from + (to - from) * e)}`;
      if (k < 1) requestAnimationFrame(tick); else el.textContent = `₹${num2(to)}`;
    };
    el.textContent = `₹${num2(from)}`;
    requestAnimationFrame(tick);
  });
}

// Fold or unfold a card with its height easing between the two states. The
// button's aria-expanded is the state; .is-folded (which hides the body) goes
// on only after a closing card has finished shrinking.
function foldCard(card, btn) {
  const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  try { card._foldAnim?.cancel(); } catch {}
  const shut = btn.getAttribute("aria-expanded") !== "false";
  btn.setAttribute("aria-expanded", String(!shut));
  btn.setAttribute("aria-label", shut ? "Show this card" : "Hide this card");
  const h0 = card.offsetHeight;
  card.classList.toggle("is-folded", shut);
  const h1 = card.offsetHeight;
  if (still || typeof card.animate !== "function" || h0 === h1) return;
  if (shut) card.classList.remove("is-folded");
  card.style.overflow = "hidden";
  const a = card._foldAnim = card.animate([{ height: `${h0}px` }, { height: `${h1}px` }], { duration: 240, easing: "cubic-bezier(.2, .7, .2, 1)" });
  a.onfinish = () => {
    card.style.overflow = "";
    card._foldAnim = null;
    if (shut && btn.getAttribute("aria-expanded") === "false") card.classList.add("is-folded");
  };
  a.oncancel = () => { card.style.overflow = ""; };
}

/** Draw every card placeholder inside `root`; wire range buttons and ask buttons. */
export function hydrateCards(root, { onAsk, onRun, onFill } = {}) {
  if (!root) return;
  try { warmJourney(); } catch {}
  root.querySelectorAll(".ss-card-chart[data-card]:not([data-drawn])").forEach((el) => {
    el.dataset.drawn = "1";
    drawChart(el);
  });
  try { runCounts(root); } catch {}
  if (root.dataset.cardsWired) return;
  root.dataset.cardsWired = "1";
  const scrub = (e) => { const w = e.target.closest?.("[data-jr]"); if (w) journeyScrub(w, e.clientX); };
  root.addEventListener("pointermove", scrub);
  root.addEventListener("pointerdown", scrub);
  root.addEventListener("pointerout", (e) => {
    const w = e.target.closest?.("[data-jr]");
    if (w && !(e.relatedTarget && w.contains(e.relatedTarget))) journeyScrubEnd(w);
  });
  root.addEventListener("click", (e) => {
    const r = e.target.closest("[data-ch-range]");
    const t = e.target.closest("[data-ch-toggle]");
    const ask = e.target.closest("[data-card-ask]");
    const run = e.target.closest("[data-card-run]");
    const fill = e.target.closest("[data-card-fill]");
    const fold = e.target.closest("[data-card-fold]");
    if (fold) {
      const card = fold.closest(".ss-card");
      if (card) foldCard(card, fold);
      return;
    }
    const copy = e.target.closest("[data-card-copy]");
    if (copy) {
      let c = null;
      try { c = JSON.parse(copy.closest(".ss-card")?.dataset.card || "null"); } catch {}
      const text = c ? cardAsText(c) : "";
      if (text && navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text).then(() => {
          copy.classList.add("is-done");
          copy.setAttribute("aria-label", "Copied");
          setTimeout(() => { copy.classList.remove("is-done"); copy.setAttribute("aria-label", "Copy this table"); }, 1400);
        }).catch(() => {});
      }
      return;
    }
    const tbAll = e.target.closest("[data-tb-all]");
    const tbSort = e.target.closest("[data-tb-sort]");
    if (tbAll || tbSort) {
      const tb = e.target.closest(".ss-card-table");
      if (tb) tableClick(tb, tbAll, tbSort);
      return;
    }
    if (run) { (onRun || onAsk)?.(run.dataset.cardRun); return; }
    if (fill) { onFill?.(fill.dataset.cardFill); return; }
    if (r || t) {
      const el = e.target.closest(".ss-card-chart");
      if (!el) return;
      if (r) el.dataset.range = r.dataset.chRange;
      if (t) el.dataset[t.dataset.chToggle] = el.dataset[t.dataset.chToggle] === "1" ? "0" : "1";
      drawChart(el);
    } else if (ask && onAsk) {
      onAsk(ask.dataset.cardAsk);
    }
  });
}

// ---- Charts inside Saathi's own answers ---------------------------------------
// The model asks for a chart by writing a marker on its own line:
//   [[chart TCS 6m]]   or   [[compare INFY TCS 1y]]
// The app turns the first valid one into the same interactive card /chart
// draws (real exchange data only) and removes every marker from the text.
// An unknown symbol just drops the marker: no card is better than a wrong one.

export const CHART_TOOL_NOTE = `

# CHARTS IN YOUR ANSWER
You can show the user an interactive price chart under your reply. When a chart would help (how a stock moved, a trend, comparing two stocks, "show me"), put ONE marker on its own line at the end of your reply:
[[chart SYMBOL RANGE]]  for one stock, e.g. [[chart TCS 6m]]
[[compare SYMBOL SYMBOL RANGE]]  for two, e.g. [[compare INFY TCS 1y]]
[[holdings]]  for the student's own holdings as a card: money put in, value now, profit, each holding's share, a total and the split by sector. It needs this turn's numbers, so call get_user_portfolio (or get_profit_and_loss, which reads the same holdings) first. Use it when they ask to see their portfolio or holdings, or how their money is split.
[[journey]]  for a chart of how the student's whole account value (cash plus holdings) has moved since they started. Use it when they ask how they have done over time; get_profit_and_loss gives you the numbers to talk about. The card can also draw a dashed line: the same buys and sells made in the Nifty 50 instead. Do not describe that line's numbers unless get_profit_and_loss gave you the Nifty comparison.
[[bars NAME]]  a bar chart the app builds from this turn's account lookup. After get_trade_history or get_profit_and_loss: [[bars trades by month]], [[bars trades by stock]], [[bars profit by stock]]. After get_limit_orders: [[bars orders by month]], [[bars orders by status]]. After get_user_portfolio: [[bars holdings]]. [[bars]] alone turns the ranking table from screen_stocks, get_market_movers or compare_stocks into bars. So when the student asks for a chart, a graph or bars of their orders, trades, profit or a ranking, make the lookup and write the marker. Never say the app cannot draw a bar chart.
[[orders]] and [[trades]]  the student's orders (after get_limit_orders with status all) or trades (after get_trade_history) as a list with dates, names, prices and what happened. Use one whenever they ask to see their order history or their trades, and write two or three sentences about it instead of retyping rows.
RANGE is one of 1m, 3m, 6m, 1y, 5y. Use NSE symbols. The app draws the chart from real exchange data, so do not describe numbers you have not been given; refer to "the chart below" instead. Never show a chart marker for crypto or a mutual fund. You may use up to three card markers in one reply, each on its own line, when each adds something the others do not (for example the holdings card and the journey chart).

# QUESTIONS TO TAP NEXT
End every reply that answered a question (about a stock, a fund, the market, a term or an idea, or the student's own account) with one last line of its own:
[[ask: first question | second question | third question]]
Two or three short questions the student might want to tap next, written the way they would ask them (under nine words each), each one something you can actually answer. "Why did X rise/fall?" is one only for a move clearly bigger than that share's usual day; small moves have no reported reason. The app shows them as buttons under your reply, so do not also write "want me to...?" in the text. A one-line answer, or one the student asked you to keep short, still ends with this line. Leave it out only for a greeting, small talk, a refusal, or a reply where you asked the student a question.`;

const MARKER_RE = /\[\[\s*(chart|compare)\s+([^\]]{1,60})\]\]/gi;
// [[about]]: the "who built StockSaathi" card (links and contacts come from
// here, never from the model).
const ABOUT_RE = /\[\[\s*about\s*\]\]/gi;

// ---- Tables from a lookup -----------------------------------------------------
// After a screener or movers lookup the model writes [[table]] on its own line
// and the app draws the rows that lookup returned: rank, company, the ranked
// figure, day move and price. The model never retypes the rows (24 Nov: a
// 48-company ranking arrived as one run-on paragraph after 48 price lookups).
const TABLE_RE = /\[\[\s*table\s*\]\]/gi;
const TABLE_KEEP_MS = 5 * 60 * 1000;
const TABLE_FIRST = 8;       // rows shown before "Show all"
let _lastTable = null;
// [[holdings]]: the student's own holdings as a card (get_user_portfolio).
const HOLDINGS_RE = /\[\[\s*holdings\s*\]\]/gi;
let _lastHoldings = null;
// [[journey]]: the account's value since the student started (GR-1: "your
// total net worth, with a chart of the journey"). Drawn from the saved daily
// values in state; no lookup needed.
const JOURNEY_RE = /\[\[\s*journey\s*\]\]/gi;

// The dashed line on the journey card: the same buys and sells made in the
// Nifty 50 instead (GR-1 draws "portfolio vs market"). It uses the report
// card's own benchmark function, so the card and the P&L lookup agree. The
// card is built in one go with no waiting, so the Nifty closes and that
// function are fetched ahead of time, the first time a chat is drawn.
let _benchFn = null, _journeyWarm = false;
const JR_IST = 5.5 * 3_600_000;
const jrDate = (ms) => new Date(ms + JR_IST).toISOString().slice(0, 10);
function journeyTrades() {
  let tx = [];
  try { tx = getState().transactions || []; } catch { tx = []; }
  return tx.filter((t) => t && t.symbol && t.qty > 0 && t.qty <= 1e7 && t.pricePaise > 0 && Number(t.ts) > 0 && (t.side === "BUY" || t.side === "SELL"))
    .map((t) => inTodaysShares(t)).sort((a, b) => a.ts - b.ts);
}
export function warmJourney() {
  if (_journeyWarm) return;
  const first = journeyTrades().find((t) => t.side === "BUY");
  if (!first) return;
  _journeyWarm = true;
  import("../coach/reportCardCore.js").then((m) => { _benchFn = m.benchmarkPl; }).catch(() => { _journeyWarm = false; });
  niftyCloses(first.ts).catch(() => {});
}
/** For each kept point, what the account would be worth on the Nifty route; null when it cannot be worked out. */
function niftyRoute(keep) {
  if (!_benchFn) return null;
  const tx = journeyTrades();
  const first = tx.find((t) => t.side === "BUY");
  const closes = first ? cachedNiftyCloses(first.ts) : null;
  if (!closes) return null;
  const gain = (t) => {
    const d = jrDate(t);
    const r = _benchFn(tx.filter((x) => x.ts <= t), closes.filter((c) => c[0] <= d));
    return r ? r.benchPlPaise / 100 : 0;
  };
  const g0 = gain(keep[0][0]);
  const out = keep.map((p) => +(keep[0][1] + gain(p[0]) - g0).toFixed(2));
  if (out.some((v) => !(v > 0 && v < 1e11)) || !out.some((v) => v !== out[0])) return null;
  return out;
}

function journeyCard() {
  let hist = [];
  try { hist = getState().portfolioHistory || []; } catch { hist = []; }
  const pts = hist.map((p) => [Number(p.ts), Number(p.valuePaise) / 100])
    .filter((p) => p[0] > 0 && p[1] > 0 && p[1] < 1e11).sort((a, b) => a[0] - b[0]);
  if (pts.length < 3) return null;
  // At most 140 points: keep the first, the last, the high and the low.
  const step = Math.ceil(pts.length / 140);
  const hi = pts.reduce((a, b) => (b[1] > a[1] ? b : a)), lo = pts.reduce((a, b) => (b[1] < a[1] ? b : a));
  const keep = pts.filter((p, i) => i % step === 0 || i === pts.length - 1 || p === hi || p === lo);
  let route = null;
  try { route = niftyRoute(keep); } catch { route = null; }
  return { type: "journey", at: Date.now(), pts: keep.map((p, i) => (route ? [p[0], +p[1].toFixed(2), route[i]] : [p[0], +p[1].toFixed(2)])) };
}

function journeyHtml(c) {
  const pts = Array.isArray(c.pts) ? c.pts : [];
  if (pts.length < 3) return "";
  const age = Date.now() - (c.at || 0), fresh = age >= 0 && age < 1500;
  const W = 600, H = 170, padT = 14, padB = 10;
  const t0 = pts[0][0], t1 = pts[pts.length - 1][0];
  // The Nifty route (third number of each point) shares the scale when present.
  const hasRoute = pts.every((p) => Number.isFinite(p[2]));
  const vs = pts.flatMap((p) => (hasRoute ? [p[1], p[2]] : [p[1]]));
  const vMin = Math.min(...vs), vMax = Math.max(...vs), span = vMax - vMin || 1;
  const x = (t) => (t1 === t0 ? 0 : ((t - t0) / (t1 - t0)) * W);
  // A value that never moved draws through the middle, not along the floor.
  const y = (v) => (vMax === vMin ? H / 2 : padT + (1 - (v - vMin) / span) * (H - padT - padB));
  const line = pts.map((p, i) => `${i ? "L" : "M"}${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`).join("");
  const routeLine = hasRoute ? pts.map((p, i) => `${i ? "L" : "M"}${x(p[0]).toFixed(1)} ${y(p[2]).toFixed(1)}`).join("") : "";
  const first = pts[0], last = pts[pts.length - 1];
  const hi = pts.reduce((a, b) => (b[1] > a[1] ? b : a)), lo = pts.reduce((a, b) => (b[1] < a[1] ? b : a));
  const d = last[1] - first[1], pct = (d / first[1]) * 100, up = d >= 0;
  const day = (t) => new Date(t).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "2-digit" });
  const rs2 = (v) => `₹${num2(v)}`;
  const dot = (p, cls) => `<circle class="${cls}" cx="${x(p[0]).toFixed(1)}" cy="${y(p[1]).toFixed(1)}" r="3.5"/>`;
  const title = L("Your account since you started", "Shuru se ab tak aapka account");
  return `<div class="ss-card ss-card-journey ${up ? "is-up" : "is-down"}${fresh ? " is-fresh" : ""}" data-card="${esc(JSON.stringify(c))}">
    <div class="ss-tb-head">${FOLD_BTN}<div class="ss-card-title">${esc(title)}</div>
      <p class="ss-tb-sub">${rs2(last[1])} ${L("now", "abhi")}, <b class="${up ? "up" : "down"}">${up ? "+" : "−"}${Math.abs(pct).toFixed(2)}%</b> ${L("since", "jab se")} ${esc(day(first[0]))}. ${L("Cash and holdings together, one point a day.", "Cash aur holdings milakar, din ka ek point.")}</p></div>
    <div class="ss-jr-wrap" data-jr><svg class="ss-jr" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(`${title}: ${rs2(first[1])} to ${rs2(last[1])}`)}">
      <path class="ss-jr-area" d="${line}L${W} ${H}L0 ${H}Z"/>
      ${routeLine ? `<path class="ss-jr-route" d="${routeLine}"/>` : ""}
      <path class="ss-jr-line" pathLength="1" d="${line}"/>
      ${dot(hi, "ss-jr-hi")}${dot(lo, "ss-jr-lo")}${dot(last, "ss-jr-now")}
    </svg><i class="ss-jr-x" hidden></i><i class="ss-jr-pt" hidden></i><span class="ss-jr-tip" hidden></span></div>
    ${hasRoute ? `<p class="ss-jr-legend"><span><i class="ss-jr-sw"></i>${L("Your account", "Aapka account")}</span><span><i class="ss-jr-sw is-route"></i><span>${L("The same buys and sells made in the Nifty 50", "Wahi buy aur sell Nifty 50 mein")}: <b>${rs2(last[2])}</b> ${L("now", "abhi")}</span></span></p>` : ""}
    <dl class="ss-jr-key">
      <div><dt>${L("Started", "Shuruaat")}</dt><dd>${rs2(first[1])}<i>${esc(day(first[0]))}</i></dd></div>
      <div><dt>${L("Highest", "Sabse upar")}</dt><dd>${rs2(hi[1])}<i>${esc(day(hi[0]))}</i></dd></div>
      <div><dt>${L("Lowest", "Sabse neeche")}</dt><dd>${rs2(lo[1])}<i>${esc(day(lo[0]))}</i></dd></div>
      <div><dt>${L("Now", "Abhi")}</dt><dd>${rs2(last[1])}<i>${esc(day(last[0]))}</i></dd></div>
    </dl>
  </div>`;
}

// ---- Bar charts and lists of orders and trades ---------------------------------
// Owner chat c_mwuy70dr9f7r (24 Nov 2026): "show my order history" came back as
// a paragraph with fund codes in it, and "show it as a bar graph" as "the app
// can't draw bar graphs". The account lookups now hand their rows over here
// (rememberActivity) and the app builds the chart or the list, so no number in
// them is typed by the model.
//   [[bars NAME]]   a bar chart, NAME one of the series remembered this turn
//   [[bars]]        the latest ranking table as bars, else the latest series
//   [[orders]]  [[trades]]   the rows themselves as a list
const BARS_RE = /\[\[\s*bars(?:\s+([a-z][a-z ]{1,38}?))?\s*\]\]/gi;
const LIST_RE = /\[\[\s*(orders|trades)\s*\]\]/gi;
const _series = new Map();   // name -> { card, at }
const _lists = new Map();    // "orders" | "trades" -> { card, at }
let _lastSeriesName = null;

const monthKey = (ts) => { const d = new Date(ts); return d.getFullYear() * 100 + d.getMonth(); };
const monthLabel = (key) => new Date(Math.floor(key / 100), key % 100, 1).toLocaleDateString("en-IN", { month: "short", year: "2-digit" });
const shortName = (r) => (r.fund ? fundName(r.name) : trimName(r.name || r.symbol)) || String(r.symbol);
function putSeries(name, card) {
  if (!card || !Array.isArray(card.rows) || !card.rows.length) return;
  _series.set(name, { card: { type: "bars", at: Date.now(), name, ...card }, at: Date.now() });
  _lastSeriesName = name;
}
function byMonth(rows, pick) {
  const m = new Map();
  for (const r of rows) {
    const k = monthKey(r.ts);
    const cur = m.get(k) || [0, 0];
    const which = pick(r);
    if (which === 0 || which === 1) cur[which]++;
    m.set(k, cur);
  }
  return [...m.entries()].sort((a, b) => a[0] - b[0]).slice(-12).map(([k, v]) => ({ k: monthLabel(k), v: v[0], v2: v[1] }));
}

/**
 * Called by the account lookups (agent.js) with every row they read.
 * kind "trades": [{ ts, symbol, name, fund, side, qty, price, value, pl|null }]   (rupees)
 * kind "orders": [{ ts, symbol, name, fund, side, qty, limit, status, filled|null }]
 */
export function rememberActivity(kind, rows) {
  try {
    const list = (Array.isArray(rows) ? rows : []).filter((r) => r && r.symbol && Number(r.ts) > 0).sort((a, b) => b.ts - a.ts);
    if (!list.length) return;
    if (kind === "trades") {
      _lists.set("trades", { at: Date.now(), card: { type: "activity", kind: "trades", at: Date.now(), n: list.length, rows: list.slice(0, 60).map((r) => ({
        t: r.ts, d: r.side === "SELL" ? "S" : "B", s: String(r.symbol), n: shortName(r).slice(0, 40), f: r.fund ? 1 : 0,
        q: +r.qty, p: fin(r.price), v: fin(r.value), pl: fin(r.pl) })) } });
      putSeries("trades by month", { title: L("Your trades, month by month", "Aapke trades, mahine ke hisaab se"), unit: "count",
        legend: [L("Buys", "Buy"), L("Sells", "Sell")], rows: byMonth(list, (r) => (r.side === "SELL" ? 1 : 0)) });
      const per = new Map();
      for (const r of list) { const c = per.get(r.symbol) || { k: shortName(r).slice(0, 36), v: 0, v2: 0, pl: 0, sold: 0 }; if (r.side === "SELL") { c.v2++; if (r.pl != null) { c.pl += +r.pl; c.sold++; } } else c.v++; per.set(r.symbol, c); }
      const stocks = [...per.values()];
      putSeries("trades by stock", { title: L("Which ones you traded most", "Sabse zyada kisme trade kiya"), unit: "count",
        legend: [L("Buys", "Buy"), L("Sells", "Sell")], rows: stocks.slice().sort((a, b) => (b.v + b.v2) - (a.v + a.v2)).slice(0, 12).map((c) => ({ k: c.k, v: c.v, v2: c.v2 })) });
      putSeries("profit by stock", { title: L("Booked profit, stock by stock", "Booked profit, stock ke hisaab se"), unit: "inr",
        sub: L("From your sells, against the average price you paid. Virtual money.", "Aapke sells se, average kharid price ke mukable. Virtual paisa."),
        rows: stocks.filter((c) => c.sold > 0).sort((a, b) => b.pl - a.pl).slice(0, 14).map((c) => ({ k: c.k, v: +c.pl.toFixed(2) })) });
      _lastSeriesName = "trades by month";
    } else if (kind === "orders") {
      const done = (r) => /fill/i.test(String(r.status));
      _lists.set("orders", { at: Date.now(), card: { type: "activity", kind: "orders", at: Date.now(), n: list.length, rows: list.slice(0, 60).map((r) => ({
        t: r.ts, d: r.side === "SELL" ? "S" : "B", s: String(r.symbol), n: shortName(r).slice(0, 40), f: r.fund ? 1 : 0,
        q: +r.qty, p: fin(r.filled != null ? r.filled : r.limit), st: String(r.status || "").toLowerCase().slice(0, 14) })) } });
      putSeries("orders by month", { title: L("Your orders, month by month", "Aapke orders, mahine ke hisaab se"), unit: "count",
        legend: [L("Filled", "Filled"), L("Cancelled or waiting", "Cancel ya pending")], rows: byMonth(list, (r) => (done(r) ? 0 : 1)) });
      const st = new Map();
      for (const r of list) { const k = String(r.status || "other").toLowerCase(); st.set(k, (st.get(k) || 0) + 1); }
      putSeries("orders by status", { title: L("Your orders by what happened to them", "Aapke orders ka kya hua"), unit: "count",
        rows: [...st.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ k: k[0].toUpperCase() + k.slice(1), v })) });
      _lastSeriesName = "orders by month";
    }
  } catch {}
}

function seriesFor(name) {
  const fresh = (x) => x && Date.now() - x.at < TABLE_KEEP_MS;
  const want = String(name || "").toLowerCase().replace(/\s+/g, " ").trim();
  if (want) {
    if (fresh(_series.get(want))) return _series.get(want).card;
    const words = want.split(" ").filter((w) => w !== "by" && w !== "my" && w !== "the");
    for (const [k, v] of _series) if (fresh(v) && words.every((w) => k.includes(w.replace(/s$/, "")))) return v.card;
  }
  // No name (or one that matched nothing): the latest ranking table as bars,
  // unless an account series is newer.
  const ser = fresh(_series.get(_lastSeriesName)) ? _series.get(_lastSeriesName) : null;
  const tab = _lastTable && Date.now() - _lastTable.at < TABLE_KEEP_MS ? _lastTable : null;
  if (tab && (!ser || tab.at > ser.at)) {
    const c = tab.card, m = c.kind === "movers" && c.by !== "volume" ? null : TABLE_METRICS[c.by];
    const rows = c.rows.slice(0, 12).map((r) => ({ k: r.n.slice(0, 36), v: m ? r.v : r.c })).filter((r) => r.v != null);
    if (rows.length >= 2) return { type: "bars", at: Date.now(), name: "table", title: tableTitle(c), unit: m ? `m:${c.by}` : "pct",
      sub: c.rows.length > rows.length ? L(`The first ${rows.length} of ${c.rows.length}.`, `${c.rows.length} mein se pehle ${rows.length}.`) : "", rows };
  }
  return ser ? ser.card : null;
}

function barValue(unit, v) {
  if (v == null) return "";
  if (unit === "count") return String(Math.round(v));
  if (unit === "rs") return `₹${num2(v)}`;
  if (unit === "inr") return `${v > 0 ? "+" : v < 0 ? "−" : ""}₹${num2(Math.abs(v))}`;
  if (unit === "pct") return `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)}%`;
  if (unit.startsWith("m:")) return TABLE_METRICS[unit.slice(2)]?.fmt(v) ?? num2(v);
  return num2(v);
}

function barsHtml(c) {
  const rows = (Array.isArray(c.rows) ? c.rows : []).filter((r) => r && r.k != null && Number.isFinite(+r.v));
  if (!rows.length) return "";
  const age = Date.now() - (c.at || 0), fresh = age >= 0 && age < 1500;
  const two = Array.isArray(c.legend) && c.legend.length === 2;
  const signed = !two && rows.some((r) => r.v < 0);
  const max = Math.max(1e-9, ...rows.map((r) => Math.max(Math.abs(r.v), two ? Math.abs(r.v2 || 0) : 0)));
  const w = (v) => `${Math.max(v ? 1.5 : 0, (Math.abs(v) / max) * 100).toFixed(1)}%`;
  const unit = String(c.unit || "num");
  const row = (r, k) => {
    const track = signed
      ? `<span class="ss-br-track is-signed"><span>${r.v < 0 ? `<i class="neg" style="--w:${w(r.v)}"></i>` : ""}</span><span>${r.v > 0 ? `<i class="pos" style="--w:${w(r.v)}"></i>` : ""}</span></span>`
      : `<span class="ss-br-track"><i class="a" style="--w:${w(r.v)}"></i>${two ? `<i class="b" style="--w:${w(r.v2 || 0)}"></i>` : ""}</span>`;
    const val = two ? `<b>${barValue(unit, r.v)}</b><i>${barValue(unit, r.v2 || 0)}</i>`
      : `<b class="${signed ? (r.v > 0 ? "up" : r.v < 0 ? "down" : "") : ""}">${barValue(unit, r.v)}</b>`;
    return `<div class="ss-br-row" role="listitem" style="--i:${Math.min(k, 12)}"><span class="ss-br-k">${esc(r.k)}</span>${track}<span class="ss-br-v">${val}</span></div>`;
  };
  return `<div class="ss-card ss-card-bars${two ? " is-two" : ""}${fresh ? " is-fresh" : ""}" data-card="${esc(JSON.stringify(c))}">
    <div class="ss-tb-head has-copy">${FOLD_BTN}${COPY_BTN}<div class="ss-card-title">${esc(c.title || "")}</div>${c.sub ? `<p class="ss-tb-sub">${esc(c.sub)}</p>` : ""}</div>
    ${two ? `<p class="ss-br-legend"><span><i class="a"></i>${esc(c.legend[0])}</span><span><i class="b"></i>${esc(c.legend[1])}</span></p>` : ""}
    <div class="ss-br" role="list" aria-label="${esc(c.title || "")}">${rows.map(row).join("")}</div>
  </div>`;
}

function activityHtml(c) {
  const rows = Array.isArray(c.rows) ? c.rows : [];
  if (!rows.length) return "";
  const orders = c.kind === "orders";
  const day = (t) => new Date(t).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "2-digit" });
  const qty = (q) => (Number.isInteger(q) ? String(q) : String(+q.toFixed(4)));
  const stLabel = (st) => (/fill/.test(st) ? L("Filled", "Filled") : /cancel/.test(st) ? L("Cancelled", "Cancel hua") : /pend|open|queue/.test(st) ? L("Waiting", "Pending") : /expire/.test(st) ? L("Expired", "Expire hua") : st ? st[0].toUpperCase() + st.slice(1) : "");
  const row = (r) => {
    const side = `<em class="${r.d === "S" ? "sell" : "buy"}">${r.d === "S" ? L("Sell", "Sell") : L("Buy", "Buy")}</em>`;
    const right = orders
      ? `<b class="${/fill/.test(r.st || "") ? "" : "dim"}">${esc(stLabel(r.st || ""))}</b><i>${r.p != null ? `₹${num2(r.p)}` : ""}</i>`
      : `<b>${r.v != null ? `₹${num2(r.v)}` : ""}</b><i class="${r.pl > 0 ? "up" : r.pl < 0 ? "down" : ""}">${r.pl != null ? `${r.pl > 0 ? "+" : r.pl < 0 ? "−" : ""}₹${num2(Math.abs(r.pl))}` : ""}</i>`;
    return `<a class="ss-ac-row" role="row" href="/stocks/${encodeURIComponent(r.s)}">
      <span class="ss-ac-d" role="cell">${esc(day(r.t))}</span>
      <span class="ss-ac-co" role="cell"><b>${esc(r.n)}</b><i>${side} ${esc(qty(r.q))}${!orders && r.p != null ? ` × ₹${num2(r.p)}` : ""}${r.f ? ` <span>${L("units", "units")}</span>` : ""}</i></span>
      <span class="ss-ac-v" role="cell">${right}</span>
    </a>`;
  };
  const first = rows.length > TABLE_FIRST + 2 ? rows.slice(0, TABLE_FIRST) : rows;
  const rest = rows.slice(first.length);
  const total = c.n || rows.length;
  const count = (re) => rows.filter((r) => re.test(r.st || "")).length;
  const title = orders ? L(`Your ${total} orders`, `Aapke ${total} orders`) : L(`Your ${total} trades`, `Aapke ${total} trades`);
  const sub = orders
    ? L(`${count(/fill/)} filled, ${count(/cancel/)} cancelled, ${count(/pend|open|queue/)} waiting. Newest first.`, `${count(/fill/)} filled, ${count(/cancel/)} cancel, ${count(/pend|open|queue/)} pending. Naye pehle.`)
    : L("Newest first. The second line on a sell is the profit it booked. Virtual money.", "Naye pehle. Sell ki doosri line uska booked profit hai. Virtual paisa.");
  return `<div class="ss-card ss-card-act" data-card="${esc(JSON.stringify(c))}">
    <div class="ss-tb-head has-copy">${FOLD_BTN}${COPY_BTN}<div class="ss-card-title">${esc(title)}</div><p class="ss-tb-sub">${esc(sub)}${total > rows.length ? ` ${L(`Showing the latest ${rows.length}.`, `Pichhle ${rows.length} dikh rahe hain.`)}` : ""}</p></div>
    <div class="ss-ac" role="table" aria-label="${esc(title)}">
      <div class="ss-ac-row ss-ac-cols" role="row"><span role="columnheader">${L("Date", "Date")}</span><span role="columnheader">${orders ? L("Order", "Order") : L("Trade", "Trade")}</span><span class="ss-ac-v" role="columnheader">${orders ? L("What happened", "Kya hua") : L("Value", "Value")}</span></div>
      ${first.map(row).join("")}
      ${rest.length ? `<details class="ss-hd-more"><summary>${esc(L(`Show the other ${rest.length}`, `Baaki ${rest.length} dikhao`))}</summary>${rest.map(row).join("")}</details>` : ""}
    </div>
  </div>`;
}

// [[ask: one | two | three]]: questions the student can tap to ask next.
const NEXT_RE = /\[\[\s*ask\s*:\s*([^\]]{3,260})\]\]/gi;
export function extractNext(text) {
  const m = [...String(text || "").matchAll(NEXT_RE)].pop();
  if (!m) return [];
  return m[1].split("|").map((q) => q.trim().replace(/\s+/g, " ")).filter((q) => q.length >= 3 && q.length <= 90).slice(0, 3);
}

const fin = (v) => (v != null && Number.isFinite(+v) ? +v : null);
const num2 = (v) => Number(v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const capText = (cr) => (cr >= 1e5 ? `₹${(cr / 1e5).toFixed(2)}L Cr` : `₹${Math.round(cr).toLocaleString("en-IN")} Cr`);
const volText = (v) => (v >= 1e7 ? `${(v / 1e7).toFixed(2)} Cr` : v >= 1e5 ? `${(v / 1e5).toFixed(2)} lakh` : Math.round(v).toLocaleString("en-IN"));
const TABLE_METRICS = {
  pe: { label: "P/E", fmt: num2 },
  pb: { label: "P/B", fmt: num2 },
  market_cap: { label: "Market cap", title: "market cap", fmt: capText },
  roe: { label: "ROE", fmt: (v) => `${num2(v)}%` },
  dividend_yield: { label: "Div. yield", title: "dividend yield", fmt: (v) => `${num2(v)}%` },
  debt_to_equity: { label: "Debt/equity", title: "debt to equity", fmt: num2 },
  eps: { label: "EPS", fmt: (v) => `₹${num2(v)}` },
  // Yearly profit in ₹ crore: market value / P/E (screener v3; no profit column is stored).
  net_profit: { label: "Yearly profit", title: "yearly profit", fmt: capText },
  volume: { label: "Shares", fmt: volText },
  buyers: { label: "Buyers", fmt: (v) => String(Math.round(v)) },
};
const trimName = (n) => String(n || "").replace(/\s+(limited|ltd\.?)$/i, "").trim();

function tableCardFrom(tool, f) {
  const rows = Array.isArray(f?.results) ? f.results : [];
  if (rows.length < (tool === "compare_stocks" ? 2 : 3)) return null;
  if (tool === "screen_stocks") {
    const by = TABLE_METRICS[f.sorted_by] && f.sorted_by !== "volume" ? f.sorted_by : "market_cap";
    return {
      type: "table", kind: "screen", at: Date.now(), by, dir: f.direction === "asc" ? "asc" : "desc",
      top: fin(f.top_by_size), sector: f.sector_filter ? String(f.sector_filter).slice(0, 24) : null,
      rows: rows.slice(0, 100).map((r) => ({
        s: String(r.symbol || ""), n: trimName(r.name || r.symbol).slice(0, 40),
        v: fin(by === "pe" ? r.pe : by === "market_cap" ? r.market_cap_cr : r.value),
        p: fin(r.price_inr), c: fin(r.change_pct),
      })).filter((r) => r.s),
    };
  }
  if (tool === "compare_stocks") {
    const col = { pe: "pe", pb: "pb", roe: "roe_pct", dividend_yield: "dividend_yield_pct", debt_to_equity: "debt_to_equity", eps: "eps_inr", market_cap: "market_cap_cr" };
    const by = col[f.sorted_by] ? f.sorted_by : "pe";
    return {
      type: "table", kind: "compare", at: Date.now(), by, dir: "desc",
      rows: rows.slice(0, 25).map((r) => ({
        s: String(r.symbol || ""), n: trimName(r.name || r.symbol).slice(0, 40),
        v: fin(r[col[by]]), v2: by === "pe" ? fin(r.sector_median_pe) : null,
        p: fin(r.price_inr), c: fin(r.change_pct),
      })).filter((r) => r.s),
    };
  }
  if (tool === "get_popular_on_stocksaathi") {
    return {
      type: "table", kind: "popular", at: Date.now(), by: "buyers", from: f.from || null, to: f.to || null,
      rows: rows.slice(0, 20).map((r) => {
        const inst = getInstrument(String(r.symbol || ""));
        return { s: String(r.symbol || ""), n: trimName(inst && !inst._stub && inst.name ? inst.name : r.symbol).slice(0, 40), v: fin(r.buyers), v2: fin(r.sellers), p: null, c: null };
      }).filter((r) => r.s),
    };
  }
  if (tool === "get_market_movers") {
    const by = ["losers", "volume"].includes(f.kind) ? f.kind : "gainers";
    return {
      type: "table", kind: "movers", at: Date.now(), by, session: f.session ? String(f.session).slice(0, 10) : null,
      rows: rows.slice(0, 25).map((r) => {
        const inst = getInstrument(String(r.symbol || ""));
        return {
          s: String(r.symbol || ""), n: trimName(inst && !inst._stub && inst.name ? inst.name : r.symbol).slice(0, 40),
          v: by === "volume" ? fin(r.volume) : null, p: fin(r.close_inr), c: fin(r.change_pct),
        };
      }).filter((r) => r.s),
    };
  }
  return null;
}

// Long cards can be folded down to their title (GR-1's cards have the same
// chevron). The click is handled once for all cards in hydrateCards().
const FOLD_BTN = `<button type="button" class="ss-fold" data-card-fold aria-expanded="true" aria-label="Hide this card"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 15l6-6 6 6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`;

// "HDFC Balanced Advantage Fund - Direct Plan - Growth Option" -> the fund's name.
const fundName = (n) => String(n || "").replace(/\s*[-(]\s*(direct|regular)\b.*$/i, "").replace(/\s*-\s*growth\b.*$/i, "").trim();

// Copy a table card's rows, tab-separated, so they paste straight into a sheet.
const COPY_BTN = `<button type="button" class="ss-fold ss-copy" data-card-copy aria-label="Copy this table"><svg class="ss-copy-a" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg><svg class="ss-copy-b" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg></button>`;

/** The rows of a table or holdings card as tab-separated text, with a header line. */
export function cardAsText(c) {
  const line = (cells) => cells.map((x) => String(x == null ? "" : x).replace(/[\t\n\r]+/g, " ")).join("\t");
  const rows = Array.isArray(c?.rows) ? c.rows : [];
  if (c?.type === "holdings") {
    const out = [line(["Holding", "Symbol", "Worth now (Rs)", "Put in (Rs)", "Profit (Rs)", "Profit %"])];
    const one = (n, sym, cur, inv) => line([n, sym, cur.toFixed(2), inv.toFixed(2), (cur - inv).toFixed(2), inv > 0 ? (((cur - inv) / inv) * 100).toFixed(2) : ""]);
    for (const r of rows) out.push(one(r.n, r.f ? "Mutual fund" : r.s, +r.c, +r.i));
    const inv = c.inv != null ? +c.inv : rows.reduce((a, r) => a + r.i, 0), cur = c.cur != null ? +c.cur : rows.reduce((a, r) => a + r.c, 0);
    out.push(one("All together", "", cur, inv));
    return out.join("\n");
  }
  if (c?.type === "bars") {
    const two = Array.isArray(c.legend) && c.legend.length === 2;
    const out = [line(two ? ["", c.legend[0], c.legend[1]] : ["", c.title || "Value"])];
    for (const r of rows) out.push(line(two ? [r.k, r.v, r.v2 || 0] : [r.k, r.v]));
    return out.join("\n");
  }
  if (c?.type === "activity") {
    const day = (t) => new Date(Number(t) + 19800000).toISOString().slice(0, 10);   // India's date
    const orders = c.kind === "orders";
    const out = [line(orders ? ["Date", "Side", "Name", "Symbol", "Qty", "Price (Rs)", "Status"] : ["Date", "Side", "Name", "Symbol", "Qty", "Price (Rs)", "Value (Rs)", "Booked profit (Rs)"])];
    for (const r of rows) out.push(line(orders ? [day(r.t), r.d === "S" ? "SELL" : "BUY", r.n, r.s, r.q, r.p, r.st] : [day(r.t), r.d === "S" ? "SELL" : "BUY", r.n, r.s, r.q, r.p, r.v, r.pl]));
    return out.join("\n");
  }
  if (c?.type === "table") {
    const m = c.kind === "movers" && c.by !== "volume" ? null : TABLE_METRICS[c.by];
    const head = ["#", "Company", "Symbol"].concat(m ? [m.label] : [], c.kind === "popular" ? [] : ["Day move %", "Price (Rs)"]);
    const out = [line(head)];
    rows.forEach((r, i) => out.push(line([i + 1, r.n, r.s].concat(m ? [r.v == null ? "" : m.fmt(r.v)] : [], c.kind === "popular" ? [] : [r.c == null ? "" : Number(r.c).toFixed(2), r.p == null ? "" : Number(r.p).toFixed(2)]))));
    return out.join("\n");
  }
  return "";
}

function holdingsCardFrom(f) {
  const all = Array.isArray(f?.holdings) ? f.holdings : [];
  const rows = all.filter((h) => h && h.symbol && Number.isFinite(+h.invested_inr) && Number.isFinite(+h.value_inr));
  if (!rows.length) return null;
  const sum = f.holdings_summary || {};
  return {
    type: "holdings", at: Date.now(),
    inv: fin(sum.invested_inr), cur: fin(sum.value_now_inr), cash: fin(f.cash_inr),
    left: Math.max(0, all.length - rows.length),
    split: (Array.isArray(sum.split_by_sector_pct) ? sum.split_by_sector_pct : []).slice(0, 12)
      .map((x) => ({ k: String(x.sector || "Other").slice(0, 36), p: fin(x.pct) || 0 })),
    rows: rows.slice().sort((a, b) => b.value_inr - a.value_inr).slice(0, 40).map((h) => ({
      s: String(h.symbol), n: (h.kind === "MF" ? fundName(h.name) || String(h.symbol) : trimName(h.name || h.symbol)).slice(0, 40),
      f: h.kind === "MF" ? 1 : 0, i: +h.invested_inr, c: +h.value_inr, w: fin(h.share_of_holdings_pct),
    })),
  };
}

// The holdings card. Each row: the holding and its share, what it is worth now
// over what was put in, and the profit. Then a total, and a bar that shows how
// the money is split. Rows past the eighth sit behind a native disclosure, so
// the card needs no listeners of its own.
function holdingsHtml(c) {
  const rows = Array.isArray(c.rows) ? c.rows : [];
  if (!rows.length) return "";
  const age = Date.now() - (c.at || 0);
  const fresh = age >= 0 && age < 1500;
  const rs2 = (v) => `₹${num2(v)}`;
  const gain = (put, now) => {
    const d = now - put, sign = d > 0 ? "+" : d < 0 ? "−" : "";
    return { cls: d > 0 ? "up" : d < 0 ? "down" : "", pct: put > 0 ? `${sign}${Math.abs((d / put) * 100).toFixed(2)}%` : "—", amt: `${sign}${rs2(Math.abs(d))}` };
  };
  const row = (r, k) => {
    const g = gain(r.i, r.c);
    return `<a class="ss-hd-row" role="row" style="--i:${Math.min(k, 9)}" href="/stocks/${encodeURIComponent(r.s)}">
      <span class="ss-hd-co" role="cell"><b>${esc(r.n)}</b><i><span>${r.f ? L("Mutual fund", "Mutual fund") : esc(r.s)}</span>${r.w != null ? `<span>${r.w.toFixed(1)}%<span class="ss-hd-lbl"> ${L("of holdings", "hissa")}</span></span>` : ""}</i></span>
      <span class="ss-hd-num" role="cell"><b>${rs2(r.c)}</b><i><span class="ss-hd-lbl">${L("put in", "lagaya")} </span>${rs2(r.i)}</i></span>
      <span class="ss-hd-num" role="cell"><b class="${g.cls}">${g.pct}</b><i>${g.amt}</i></span>
    </a>`;
  };
  const first = rows.length > TABLE_FIRST + 2 ? rows.slice(0, TABLE_FIRST) : rows;
  const rest = rows.slice(first.length);
  const inv = c.inv != null ? c.inv : rows.reduce((a, r) => a + r.i, 0);
  const cur = c.cur != null ? c.cur : rows.reduce((a, r) => a + r.c, 0);
  const all = gain(inv, cur);
  const split = (Array.isArray(c.split) ? c.split : []).filter((x) => x.p > 0);
  const shown = split.length > 6 ? split.slice(0, 5).concat([{ k: L("Everything else", "Baaki sab"), p: +split.slice(5).reduce((a, x) => a + x.p, 0).toFixed(1) }]) : split;
  // The whole account by kind (GR-1 draws a pie by asset class): shares,
  // mutual funds and cash. Needs the cash figure, so older saved cards skip it.
  const kinds = (() => {
    if (c.cash == null || !(c.cash >= 0)) return [];
    const st = rows.reduce((a, r) => a + (r.f ? 0 : r.c), 0), fu = rows.reduce((a, r) => a + (r.f ? r.c : 0), 0), tot = st + fu + c.cash;
    if (!(tot > 0)) return [];
    return [[L("Shares", "Shares"), st], [L("Mutual funds", "Mutual funds"), fu], [L("Cash", "Cash"), c.cash]]
      .filter((x) => x[1] > 0).map((x) => ({ k: x[0], p: +((x[1] / tot) * 100).toFixed(1) }));
  })();
  const splitBar = (list, cap) => `<div class="ss-al-wrap">${cap ? `<p class="ss-al-cap">${esc(cap)}</p>` : ""}<div class="ss-al" role="img" aria-label="${esc(`${cap ? cap + ": " : ""}${list.map((x) => `${x.k} ${x.p}%`).join(", ")}`)}">${list.map((x, k) => `<span style="--w:${x.p}%;--i:${k}"></span>`).join("")}</div>
    <ul class="ss-al-key">${list.map((x) => `<li><i aria-hidden="true"></i>${esc(x.k)} <b>${x.p.toFixed(1)}%</b></li>`).join("")}</ul></div>`;
  const title = rows.length === 1 ? L("Your holding", "Aapki holding") : L(`Your ${rows.length} holdings`, `Aapki ${rows.length} holdings`);
  const sub = `${L("Worth", "Abhi")} ${rs2(cur)} ${L("now, on", "ki value,")} ${rs2(inv)} ${L("put in.", "lagaya tha.")}${c.left ? ` ${L(`${c.left} with broken data left out.`, `${c.left} kharab data wali holdings chhodi gayi.`)}` : ""}`;
  return `<div class="ss-card ss-card-hold${fresh ? " is-fresh" : ""}" data-card="${esc(JSON.stringify(c))}"${fresh ? ` style="--el:${age}ms"` : ""}>
    <div class="ss-tb-head has-copy">${FOLD_BTN}${COPY_BTN}<div class="ss-card-title">${esc(title)}</div><p class="ss-tb-sub">${esc(sub)}</p></div>
    ${kinds.length > 1 ? splitBar(kinds, L("Your whole account", "Aapka poora account")) : ""}
    ${shown.length > 1 ? splitBar(shown, kinds.length > 1 ? L("Your holdings by sector", "Holdings, sector ke hisaab se") : "") : ""}
    <div class="ss-hd" role="table" aria-label="${esc(title)}">
      <div class="ss-hd-row ss-hd-cols" role="row"><span role="columnheader">${L("Holding", "Holding")}</span><span class="ss-hd-num" role="columnheader">${L("Worth now", "Abhi ki value")}</span><span class="ss-hd-num" role="columnheader">${L("Profit", "Profit")}</span></div>
      ${first.map(row).join("")}
      ${rest.length ? `<details class="ss-hd-more"><summary>${esc(L(`Show the other ${rest.length}`, `Baaki ${rest.length} dikhao`))}</summary>${rest.map((r) => row(r, 0)).join("")}</details>` : ""}
      <div class="ss-hd-row ss-hd-total" role="row">
        <span class="ss-hd-co" role="cell"><b>${esc(L("All together", "Sab milakar"))}</b>${c.cash != null ? `<i><span>${L("plus", "aur")} ${rs2(c.cash)} ${L("cash", "cash")}</span></i>` : ""}</span>
        <span class="ss-hd-num" role="cell"><b data-count-from="${(+inv).toFixed(2)}" data-count-to="${(+cur).toFixed(2)}">${rs2(cur)}</b><i><span class="ss-hd-lbl">${L("put in", "lagaya")} </span>${rs2(inv)}</i></span>
        <span class="ss-hd-num" role="cell"><b class="${all.cls}">${all.pct}</b><i>${all.amt}</i></span>
      </div>
    </div>
  </div>`;
}

/**
 * Keep a portfolio result for the [[holdings]] card. The portfolio lookup's
 * result arrives through rememberTable(); get_profit_and_loss reads the same
 * portfolio inside itself and hands it over here, so a reply that used only
 * that lookup can still show the card (replay case two-cards, 24 Nov 2026).
 */
export function rememberHoldings(pf) {
  try {
    // A split this morning: no card until its first new price, also not the one from before.
    if (pf?.total_not_known_yet) { _lastHoldings = null; return; }
    const hold = pf && pf.ok !== false ? holdingsCardFrom(pf) : null;
    if (hold) {
      _lastHoldings = { card: hold, at: Date.now() };
      const keep = _lastSeriesName;
      putSeries("holdings", { title: L("What each holding is worth", "Har holding ki value"), unit: "rs",
        rows: hold.rows.slice().sort((a, b) => b.c - a.c).slice(0, 14).map((r) => ({ k: r.n.slice(0, 36), v: r.c })) });
      if (keep) _lastSeriesName = keep;
    }
  } catch {}
}

/** Called with each round of lookup results; keeps the latest rows a table can show. */
export function rememberTable(lookups) {
  for (const l of lookups || []) {
    if (l?.status !== "returned" || !l.facts) continue;
    if (l.tool === "get_user_portfolio") {
      rememberHoldings(l.facts);
      continue;
    }
    const card = tableCardFrom(l.tool, l.facts);
    if (card && card.rows.length >= (l.tool === "compare_stocks" ? 2 : 3)) _lastTable = { card, at: Date.now() };
    // Too few rows for a table: [[table]] under this answer may not draw the one before.
    else if (["screen_stocks", "compare_stocks", "get_popular_on_stocksaathi", "get_market_movers"].includes(l.tool)) _lastTable = null;
  }
}

function tableTitle(c) {
  if (c.kind === "popular") {
    const d = c.to ? new Date(`${c.to}T00:00:00`) : null;
    const when = d && !isNaN(d) ? `, ${d.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}` : "";
    return `${L("Most bought on StockSaathi", "StockSaathi par sabse zyada kharide gaye")}${c.from && c.from !== c.to ? "" : when}`;
  }
  if (c.kind === "compare") return `${c.rows.length} ${L("companies by", "companies,")} ${TABLE_METRICS[c.by]?.title || TABLE_METRICS[c.by]?.label || "P/E"}`;
  if (c.kind === "movers") {
    const what = c.by === "losers" ? L("Biggest fallers", "Sabse zyada gire") : c.by === "volume" ? L("Most traded", "Sabse zyada trade hue") : L("Biggest gainers", "Sabse zyada badhe");
    const d = c.session ? new Date(`${c.session}T00:00:00`) : null;
    return d && !isNaN(d) ? `${what}, ${d.toLocaleDateString("en-IN", { day: "numeric", month: "short" })}` : what;
  }
  const label = TABLE_METRICS[c.by]?.title || TABLE_METRICS[c.by]?.label || "size";
  const sector = c.sector ? `${c.sector.toLowerCase()} ` : "";
  if (c.top) return `${c.top} largest ${sector}companies by ${label}`;
  return `${sector ? sector[0].toUpperCase() + sector.slice(1) : ""}${sector ? "companies" : "Companies"} by ${label}`;
}

function tableRowsHtml(c, key = "rank", dir = "asc", open = false) {
  const m = c.kind === "movers" && c.by !== "volume" ? null : TABLE_METRICS[c.by];
  const rows = c.rows.map((r, i) => ({ ...r, i: i + 1 }));
  const val = { rank: (r) => r.i, name: (r) => r.n.toLowerCase(), metric: (r) => r.v, move: (r) => r.c }[key] || ((r) => r.i);
  rows.sort((a, b) => {
    const x = val(a), y = val(b);
    if (x == null || y == null) return (x == null) - (y == null);     // blanks last, whichever way
    const d = typeof x === "string" ? x.localeCompare(y) : x - y;
    return (dir === "asc" ? d : -d) || a.i - b.i;
  });
  const row = (r, k) => `<a class="ss-tb-row" role="row" data-s="${esc(r.s)}" style="--i:${Math.min(k, 9)}" href="/stocks/${encodeURIComponent(r.s)}">
      <span class="ss-tb-rank" role="cell">${r.i}</span>
      <span class="ss-tb-co" role="cell"><b>${esc(r.n)}</b><i>${esc(r.s)}</i></span>
      ${m ? `<span class="ss-tb-num" role="cell">${r.v == null ? "—" : esc(m.fmt(r.v))}${r.v2 != null ? `<i>${esc(c.kind === "popular" ? `${Math.round(r.v2)} ${L("sold", "beche")}` : `${L("sector", "sector")} ${m.fmt(r.v2)}`)}</i>` : ""}</span>` : ""}
      ${c.kind === "popular" ? "" : `<span class="ss-tb-px" role="cell"><b class="${r.c > 0 ? "up" : r.c < 0 ? "down" : ""}">${r.c == null ? "—" : `${r.c > 0 ? "+" : r.c < 0 ? "−" : ""}${Math.abs(r.c).toFixed(2)}%`}</b><i>${r.p == null ? "" : `₹${num2(r.p)}`}</i></span>`}
    </a>`;
  const first = rows.length > TABLE_FIRST + 2 ? rows.slice(0, TABLE_FIRST) : rows;
  const rest = rows.slice(first.length);
  return `<div class="ss-tb-body">${first.map((r, k) => row(r, k)).join("")}</div>${rest.length
    ? `<div class="ss-tb-more"${open ? "" : " inert"}><div>${rest.map((r) => row(r, 0)).join("")}</div></div>` : ""}`;
}

function tableHtml(c) {
  if (!Array.isArray(c.rows) || !c.rows.length) return "";
  const m = c.kind === "movers" && c.by !== "volume" ? null : TABLE_METRICS[c.by];
  const n = c.rows.length;
  // Rows cascade in once, when the table first appears. --el is how long ago
  // that was, so a re-render of the chat carries on instead of starting over.
  const age = Date.now() - (c.at || 0);
  const fresh = age >= 0 && age < 1200;
  const sub = c.kind === "popular"
    ? L("How many students bought each one, with virtual money. Popular is not the same as good.", "Kitne students ne virtual paise se kharida. Popular hona achha hona nahi hai.")
    : c.kind === "compare" && c.by === "pe"
    ? L("Under each P/E is the typical P/E of its sector. Day move and price are from the last session.", "Har P/E ke neeche uske sector ka typical P/E hai.")
    : c.kind === "movers"
    ? L("From NSE's end-of-day file for that session.", "NSE ki us din ki end-of-day file se.")
    : c.by === "net_profit"
    ? L("Profit over the last twelve months, an estimate worked out as market value divided by P/E. Loss-making companies are not listed.", "Pichhle 12 mahine ka profit, andaza: market value ko P/E se divide karke. Loss wali companies list mein nahi hain.")
    : `${c.dir === "asc" ? L("Lowest first.", "Sabse kam pehle.") : L("Highest first.", "Sabse zyada pehle.")} ${L("Day move and price are from the last session.", "Day move aur price pichhle session ke hain.")}`;
  const allLabel = L(`Show all ${n}`, `Saare ${n} dikhao`);
  const th = (key, label, cls = "") => `<button type="button" class="ss-tb-th ${cls}" role="columnheader" aria-sort="none" data-tb-sort="${key}">${esc(label)}</button>`;
  const vars = `${m && /^(pe|pb|roe|dividend_yield|debt_to_equity)$/.test(c.by) ? "--tb-m:62px;" : ""}${fresh ? `--el:${age}ms;` : ""}`;
  return `<div class="ss-card ss-card-table${m ? "" : " no-metric"}${c.kind === "popular" ? " no-move" : ""}${fresh ? " is-fresh" : ""}" data-card="${esc(JSON.stringify(c))}" data-sort="rank" data-dir="asc"${vars ? ` style="${vars}"` : ""}>
    <div class="ss-tb-head has-copy">${FOLD_BTN}${COPY_BTN}<div class="ss-card-title">${esc(tableTitle(c))}</div><p class="ss-tb-sub">${esc(sub)}</p></div>
    <div class="ss-tb" role="table" aria-label="${esc(tableTitle(c))}">
      <div class="ss-tb-row ss-tb-cols" role="row">${th("rank", "#", "ss-tb-rank")}${th("name", L("Company", "Company"), "ss-tb-co")}${m ? th("metric", m.label, "ss-tb-num") : ""}${c.kind === "popular" ? "" : th("move", L("Day move", "Day move"), "ss-tb-px")}</div>
      <div class="ss-tb-rows">${tableRowsHtml(c)}</div>
    </div>
    ${n > TABLE_FIRST + 2 ? `<div class="ss-card-actions"><button type="button" class="ss-card-btn ss-tb-all" data-tb-all aria-expanded="false" data-tb-label="${esc(allLabel)}">${esc(allLabel)}</button></div>` : ""}
  </div>`;
}

function tableClick(el, all, sort) {
  if (all) {
    const open = el.classList.toggle("is-open");
    all.setAttribute("aria-expanded", String(open));
    const more = el.querySelector(".ss-tb-more");
    if (more) more.inert = !open;
    all.textContent = open ? L("Show fewer", "Kam dikhao") : all.dataset.tbLabel;
    if (!open) el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    return;
  }
  let card;
  try { card = JSON.parse(el.dataset.card); } catch { return; }
  const key = sort.dataset.tbSort;
  const dir = el.dataset.sort === key ? (el.dataset.dir === "asc" ? "desc" : "asc") : (key === "name" || key === "rank" ? "asc" : "desc");
  el.dataset.sort = key; el.dataset.dir = dir;
  el.classList.remove("is-fresh");
  const calm = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const before = new Map();
  if (!calm) el.querySelectorAll("a.ss-tb-row").forEach((r) => { const b = r.getBoundingClientRect(); if (b.height) before.set(r.dataset.s, b.top); });
  el.querySelector(".ss-tb-rows").innerHTML = tableRowsHtml(card, key, dir, el.classList.contains("is-open"));
  if (!calm && typeof Element.prototype.animate === "function") {
    el.querySelectorAll("a.ss-tb-row").forEach((r) => {
      const b = r.getBoundingClientRect();
      if (!b.height) return;
      const was = before.get(r.dataset.s);
      const frames = was == null
        ? [{ opacity: 0 }, { opacity: 1 }]
        : Math.abs(was - b.top) > 1 ? [{ transform: `translateY(${Math.max(-260, Math.min(260, was - b.top))}px)` }, { transform: "none" }] : null;
      if (frames) r.animate(frames, { duration: 300, easing: "cubic-bezier(.2,.7,.2,1)" });
    });
  }
  el.querySelectorAll("[data-tb-sort]").forEach((b) => b.setAttribute("aria-sort", b === sort ? (dir === "asc" ? "ascending" : "descending") : "none"));
}

/**
 * What a table card showed, for the model's view of the chat history and for
 * the figure check (same tag as the lookup records, so its numbers count as
 * looked up). Empty for every other card.
 */
export function cardRecord(card) {
  if (card?.type === "holdings" && Array.isArray(card.rows)) {
    const rows = card.rows.map((r) => `${r.s} put in ₹${r.i} now ₹${r.c}${r.w != null ? ` share ${r.w}%` : ""}`);
    return `\n\n<stocksaathi_lookup_provenance>${JSON.stringify({ shown_as_card: "the student's holdings", total_put_in: card.inv, total_now: card.cur, cash: card.cash, rows })}</stocksaathi_lookup_provenance>`;
  }
  if (card?.type === "bars" && Array.isArray(card.rows)) {
    const rows = card.rows.slice(0, 14).map((r) => `${r.k}: ${r.v}${r.v2 != null ? ` / ${r.v2}` : ""}`);
    return `\n\n<stocksaathi_lookup_provenance>${JSON.stringify({ shown_as_card: `bar chart: ${card.title}`, ...(card.legend ? { bars: card.legend.join(" / ") } : {}), rows })}</stocksaathi_lookup_provenance>`;
  }
  if (card?.type === "activity" && Array.isArray(card.rows)) {
    return `\n\n<stocksaathi_lookup_provenance>${JSON.stringify({ shown_as_card: `list of the student's ${card.n || card.rows.length} ${card.kind}`, rows_shown: card.rows.length })}</stocksaathi_lookup_provenance>`;
  }
  if (card?.type === "journey" && Array.isArray(card.pts) && card.pts.length) {
    const a = card.pts[0], b = card.pts[card.pts.length - 1];
    return `\n\n<stocksaathi_lookup_provenance>${JSON.stringify({ shown_as_card: "account value over time", first: `₹${a[1]}`, latest: `₹${b[1]}`, ...(Number.isFinite(b[2]) ? { dashed_line_same_buys_and_sells_in_nifty_50_latest: `₹${b[2]}` } : {}), points: card.pts.length })}</stocksaathi_lookup_provenance>`;
  }
  if (card?.type !== "table" || !Array.isArray(card.rows)) return "";
  const m = card.kind === "movers" && card.by !== "volume" ? null : TABLE_METRICS[card.by];
  const rows = card.rows.slice(0, 60).map((r, i) => `${i + 1} ${r.s}${m && r.v != null ? ` ${m.label} ${r.v}` : ""}${r.v2 != null ? (card.kind === "popular" ? ` sellers ${r.v2}` : ` sector ${r.v2}`) : ""}${r.p != null ? ` ₹${r.p.toFixed(2)}` : ""}${r.c != null ? ` ${r.c > 0 ? "+" : ""}${r.c}%` : ""}`).join("; ");
  return `\n\n<stocksaathi_lookup_provenance>${JSON.stringify({ shown_as_table: tableTitle(card), rows })}</stocksaathi_lookup_provenance>`;
}

/** Text as shown while it streams: markers (and a half-typed one) hidden. */
export function hideChartMarkers(text) {
  return String(text || "").replace(MARKER_RE, "").replace(ABOUT_RE, "").replace(TABLE_RE, "").replace(HOLDINGS_RE, "").replace(JOURNEY_RE, "").replace(BARS_RE, "").replace(LIST_RE, "").replace(NEXT_RE, "").replace(/\[\[[^\]]{0,270}$/, "").replace(/\n{3,}/g, "\n\n").trimEnd();
}

/**
 * { text, card, cards, next } for a finished reply. Every valid marker becomes
 * a card, in the order written, up to three (GR-1 puts a table and a chart in
 * one answer; until 24 Nov 2026 only the first marker counted). `card` is the
 * first one, for the places that show a single card.
 */
export function extractChartMarker(text) {
  const src = String(text || "");
  const found = [];
  const at = (re) => { re.lastIndex = 0; const m = re.exec(src); re.lastIndex = 0; return m ? m.index : -1; };
  let i = at(ABOUT_RE);
  if (i >= 0) found.push({ i, card: { type: "about" } });
  for (const m of src.matchAll(MARKER_RE)) {
    const kind = m[1].toLowerCase();
    const toks = m[2].trim().split(/\s+/);
    const rangeTok = toks.find((t) => /^\d+\s*[a-z]+$/i.test(t));
    const names = toks.filter((t) => t !== rangeTok);
    if (kind === "chart") {
      const sym = resolveSymbol(names.join(" ")) || resolveSymbol(names[0]);
      if (sym) found.push({ i: m.index, card: { type: "chart", sym, range: parseRange(rangeTok, "3mo") } });
    } else {
      const x = resolveSymbol(names[0]), y = resolveSymbol(names[1]);
      if (x && y && x !== y) found.push({ i: m.index, card: { type: "compare", syms: [x, y], range: parseRange(rangeTok, "1y") } });
    }
  }
  // [[table]]: the rows of the latest screener, movers or comparison lookup.
  i = at(TABLE_RE);
  if (i >= 0 && _lastTable && Date.now() - _lastTable.at < TABLE_KEEP_MS) found.push({ i, card: _lastTable.card });
  // [[holdings]]: the holdings the portfolio lookup returned this turn.
  i = at(HOLDINGS_RE);
  if (i >= 0 && _lastHoldings && Date.now() - _lastHoldings.at < TABLE_KEEP_MS) found.push({ i, card: _lastHoldings.card });
  i = at(JOURNEY_RE);
  if (i >= 0) { const j = journeyCard(); if (j) found.push({ i, card: j }); }
  for (const m of src.matchAll(BARS_RE)) { const b = seriesFor(m[1]); if (b) found.push({ i: m.index, card: { ...b, at: Date.now() } }); }
  for (const m of src.matchAll(LIST_RE)) {
    const l = _lists.get(m[1].toLowerCase());
    if (l && Date.now() - l.at < TABLE_KEEP_MS) found.push({ i: m.index, card: { ...l.card, at: Date.now() } });
  }
  const cards = [];
  for (const f of found.sort((p, q) => p.i - q.i)) {
    const key = JSON.stringify({ ...f.card, at: 0 });
    if (cards.length < 3 && !cards.some((c) => JSON.stringify({ ...c, at: 0 }) === key)) cards.push(f.card);
  }
  return { text: hideChartMarkers(text), card: cards[0] || null, cards, next: extractNext(text) };
}
