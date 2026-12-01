// =============================================================================
// HEADS-UP COPY — the before-trade line (coach/headsUp.js), English and
// Hinglish.
//
// Same rule as biasCopy.js: reflection only, never advice (SEBI). No "should",
// no "recommend", no telling anyone to buy or sell; it shows the student their
// own numbers and names the pattern. Every number comes from the detector's
// evidence or from decisionFacts(), which are real data. Written before the
// order exists, so it says "would", where the after-trade note says "you did".
// scripts/test-headsup.mjs checks every line for banned words.
// =============================================================================

import { formatRupees } from "../money.js";

const num = (x, d = 1) => Math.abs(Number(x) || 0).toLocaleString("en-IN", { maximumFractionDigits: d });
const pct = (x) => `${num(x)}%`;                       // evidence numbers are already in %
const share = (f) => pct((Number(f) || 0) * 100);      // a 0..1 fraction
const rs = (p) => formatRupees(p, { showDecimals: true });
const signed = (p) => `${p >= 0 ? "+" : "−"}${rs(Math.abs(p))}`;
const signedPct = (f) => `${f >= 0 ? "+" : "−"}${share(Math.abs(f))}`;
const qtyText = (q, kind) => kind === "MF"
  ? `${(Number(q) || 0).toLocaleString("en-IN", { maximumFractionDigits: 4 })} units`
  : `${(Number(q) || 0).toLocaleString("en-IN", { maximumFractionDigits: 4 })}`;
const nth = (n) => {
  const k = Math.round(n), t = k % 100;
  if (t >= 11 && t <= 13) return `${k}th`;
  return `${k}${["th", "st", "nd", "rd"][k % 10] || "th"}`;
};

// One line per detector. e = the detector's evidence, s = what the student
// calls the stock (symbol or fund name), f = decisionFacts().
const BIAS_LINES = {
  concentration: (e, s) => ({
    en: `After this buy, ${s} would be ${pct(e.concentration_pct)} of all your money. If it fell 10%, your whole portfolio would drop about ${pct(e.concentration_pct / 10)}.`,
    hi: `Is buy ke baad ${s} tumhare kul paison ka ${pct(e.concentration_pct)} ho jaayega. Agar ye 10% gira, to poora portfolio lagbhag ${pct(e.concentration_pct / 10)} girega.`,
  }),
  sector_concentration: (e) => ({
    en: `After this buy, ${e.top_sector} would be ${pct(e.sector_pct)} of the money you have in stocks, across ${e.stocks_in_sector} stocks. One piece of bad news for that sector would hit all of them together.`,
    hi: `Is buy ke baad stocks me lage paison ka ${pct(e.sector_pct)} ${e.top_sector} me hoga, ${e.stocks_in_sector} stocks me. Us sector ki ek buri khabar sab ko ek saath hila degi.`,
  }),
  pump_chase: (e, s) => ({
    en: `${s} is already up ${pct(e.intraday_gain_pct)} today. On a normal day it moves about ±${pct(e.typical_day_pct)}, so this is an unusual jump for it.`,
    hi: `${s} aaj pehle hi ${pct(e.intraday_gain_pct)} upar hai. Normal din me ye lagbhag ±${pct(e.typical_day_pct)} hilta hai, to ye iske liye bada uchhaal hai.`,
  }),
  fomo: (e, s) => ({
    en: `${s} has climbed ${pct(e.run_up_pct)} in the last ${e.sessions} sessions, far more than it usually moves. Buying right after a run like this is what FOMO buying often looks like.`,
    hi: `${s} pichhle ${e.sessions} sessions me ${pct(e.run_up_pct)} chadh chuka hai, apni normal chaal se kaafi zyada. Aisi tezi ke turant baad khareedna aksar FOMO buying hota hai.`,
  }),
  anchoring: (e, s) => ({
    en: `This would buy more ${s} at ${pct(e.below_cost_pct)} below what you paid. Adding more to bring your average price down is called averaging down.`,
    hi: `Ye ${s} ko tumhari khareed se ${pct(e.below_cost_pct)} neeche aur khareedega. Average price neeche laane ke liye aur khareedna averaging down kehlata hai.`,
  }),
  panic_sell: (e, s) => ({
    en: `This would sell ${e.sold_pct >= 99 ? "all your" : `${e.sold_pct}% of your`} ${s} at a ${pct(e.pl_pct)} loss, right after a ${pct(e.drop_pct)} fall in ${e.drop_sessions === 1 ? "1 session" : `${e.drop_sessions} sessions`}. On a normal day it moves about ±${pct(e.typical_day_pct)}. Did something change at the company, or only the price?`,
    hi: `Ye ${e.sold_pct >= 99 ? "poora" : `${e.sold_pct}%`} ${s} ${pct(e.pl_pct)} loss pe bechega, ${e.drop_sessions === 1 ? "1 session" : `${e.drop_sessions} sessions`} me ${pct(e.drop_pct)} girne ke turant baad. Normal din me ye lagbhag ±${pct(e.typical_day_pct)} hilta hai. Company me kuch badla hai, ya sirf price?`,
  }),
  disposition: (e) => ({
    en: `This would sell a stock at a profit while you still hold ${e.losers_held} ${e.losers_held === 1 ? "stock" : "stocks"} down 10% or more (${e.worst_loser} ${e.worst_loser_pct > 0 ? "+" : "−"}${pct(e.worst_loser_pct)}). In 60 days you've sold ${e.winners_sold - 1} winners and ${e.losers_sold} losers.`,
    hi: `Ye ek munafe wala stock bechega jabki tumhare paas ${e.losers_held} stock 10% ya zyada neeche hain (${e.worst_loser} ${e.worst_loser_pct > 0 ? "+" : "−"}${pct(e.worst_loser_pct)}). 60 din me tumne ${e.winners_sold - 1} munafe wale aur ${e.losers_sold} loss wale beche hain.`,
  }),
  churning: (e, s) => ({
    en: `This sell would be your ${nth(e.round_trips_30d)} quick in-and-out of ${s} in 30 days, each held under 5 days.`,
    hi: `Ye sell ${s} me 30 din ke andar tumhara ${e.round_trips_30d}va jaldi ka in-and-out hoga, har baar 5 din se kam rakha.`,
  }),
  overtrading: (e) => ({
    en: `This would be your ${nth(e.trades_today)} trade today. Lots of quick trades often means reacting to every move.`,
    hi: `Ye aaj tumhara ${e.trades_today}va trade hoga. Bahut saare jaldi ke trades aksar har chhoti chaal pe react karna hota hai.`,
  }),
};

/** Is there before-trade wording for this detector? */
export const hasHeadsUpCopy = (bias) => !!BIAS_LINES[bias];

/**
 * The line for one pick from pickHeadsUp().
 *  name: what to call the instrument (symbol, or the fund's name)
 *  hi:   Hinglish
 */
export function headsUpText(pick, facts, { name, hi = false } = {}) {
  if (!pick || !facts || facts.invalid) return "";
  const s = name || facts.symbol || (hi ? "ye stock" : "this stock");
  const lang = hi ? "hi" : "en";
  if (pick.severity === "warn" && pick.result) {
    const line = BIAS_LINES[pick.bias];
    return line ? line(pick.result.evidence || {}, s, facts)[lang] : "";
  }
  const after = facts.positionShare != null ? share(facts.positionShare) : null;
  const cash = rs(facts.freeCashAfterPaise);
  const cashShare = facts.cashShare != null ? share(facts.cashShare) : null;
  switch (pick.key) {
    case "cash_low":
      return hi
        ? `Is buy ke baad sirf ${cash} cash bachega, tumhare kul paison ka ${cashShare}. Agle idea ya kisi girawat ke liye kam jagah rahegi.`
        : `After this buy you'd have ${cash} cash left, ${cashShare} of your money. That leaves little room for your next idea or a dip.`;
    case "first_trade":
      return hi
        ? `Tumhara pehla trade! Iske baad ${s} tumhare paison ka ${after} hoga aur ${cash} cash bachega.`
        : `Your first trade! After it, ${s} would be ${after} of your money, with ${cash} cash left.`;
    case "fact_buy":
      return hi
        ? `Iske baad: ${s} = tumhare paison ka ${after} · ${cash} cash bachega (${cashShare})`
        : `After this: ${s} = ${after} of your money · ${cash} cash left (${cashShare})`;
    case "fact_sell": {
      const pl = facts.plPaise != null ? `≈ ${signed(facts.plPaise)} (${signedPct(facts.plPct)})` : null;
      if (facts.closesPosition) {
        return hi
          ? `Ye tumhari poori ${s} position band karega${pl ? ` · average ke hisaab se ${pl}` : ""}`
          : `Closes your ${s} position${pl ? ` · ${pl} vs your average price` : ""}`;
      }
      return hi
        ? `${s} ke ${qtyText(facts.heldQty, facts.kind)} me se ${qtyText(facts.qty, facts.kind)} bechega${pl ? ` · average ke hisaab se ${pl}` : ""} · baaki ${after ?? "0%"} portfolio me rahega`
        : `Sells ${qtyText(facts.qty, facts.kind)} of ${qtyText(facts.heldQty, facts.kind)}${pl ? ` · ${pl} vs your average price` : ""} · what's left = ${after ?? "0%"} of your money`;
    }
    default:
      return "";
  }
}
