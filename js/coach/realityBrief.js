// =============================================================================
// REALITY MODE, for the coach.
//
// An account an admin started on a different amount (set_starting_capital,
// docs/agents/starting-capital.md) gets this block in its dossier, so Saathi
// knows what Reality Mode is, where the money stands, what the cash can buy,
// and talks to that student in their own rupees. No other account gets a
// character of it: the dossier for everyone else is unchanged.
//
// Pure functions (no DOM, no state import), so the replay test set can build
// a fixed Reality Mode dossier and scripts/test-reality-brief.mjs can run in
// Node.
// =============================================================================

const DEFAULT_START_PAISE = 1_00_00_000;

const inr = (paise) => "₹" + (Math.round(Number(paise) || 0) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** True for an account in Reality Mode: the server flags say so, whether or not the reveal has been watched yet. */
export function isRealityAccount(s) {
  const pf = s?.portfolio;
  if (!s?.isAuthed || !pf) return false;
  return pf.realityMode === true || pf.revealPending === true;
}

/**
 * The block for the dossier.
 *   startedPaise   what the account started with
 *   cashPaise      free cash now
 *   reservedPaise  cash held by pending orders
 *   totalPaise     cash + held cash + holdings at today's prices
 *   entered        false while the student has not pressed Enter Reality Mode
 *                  on the portfolio page yet (no red theme, no badge so far)
 */
export function realityBrief({ startedPaise, cashPaise, reservedPaise = 0, totalPaise, entered = true }) {
  const start = Number(startedPaise) > 0 ? Number(startedPaise) : 0;
  const cash = Math.max(0, Number(cashPaise) || 0);
  const afterHours = Math.floor(cash / 1.2);
  const L = [];
  L.push(`# REALITY MODE (this account only; authoritative, read before you answer)`);
  L.push(`What it is: every StockSaathi account normally starts with ${inr(DEFAULT_START_PAISE)} of virtual money. This account was started on ${inr(start)} instead. The app calls that Reality Mode. The StockSaathi team set it for this account: the student did not choose it and cannot switch it off, and a portfolio reset goes back to ${inr(start)}, not ${inr(DEFAULT_START_PAISE)}. ${entered
    ? `The student sees it as a red theme across the app and a "Reality Mode" badge on the portfolio page.`
    : `The student has not pressed it yet: their portfolio page shows an "Enter Reality Mode" button next to the balance, and the app still looks the way it always did. Pressing the button plays a short reveal once; after that the app turns red and a "Reality Mode" badge stays on the portfolio page. The balance is already ${inr(start)} whether or not they press it: the button changes how the app looks, not the money. Do not say the app is red or that they have a badge until they have pressed it.`} The money is still virtual and the prices are still real. If they ask why their account was picked, say the team set it and you were not told the reason.`);
  L.push(`Where the money stands: started with ${inr(start)}; worth ${inr(totalPaise)} now; free cash ${inr(cash)}${reservedPaise > 0 ? `; ${inr(reservedPaise)} held by pending orders` : ""}.`);
  L.push(`What the cash can buy: shares are bought whole. While the market is open, one share fits only if it costs ${inr(cash)} or less. While it is closed, an order for the open holds the price plus 20%, so the share has to cost ${inr(afterHours)} or less. A mutual fund is bought by rupee amount, so a small amount works there.`);
  L.push(`How to talk to this student:`);
  L.push(`- Measure every amount against what they have. For example a share priced at 37 rupees is 37% of a 100 rupee start: give the rupees and that share together.`);
  L.push(`- When a stock comes up, compare its price with the free cash above before anything else. If one share does not fit, say so and by how many rupees.`);
  L.push(`- The usual yardsticks were written for ${inr(DEFAULT_START_PAISE)} and do not fit here. One share is most of this account, so do not warn about concentration or idle cash, and do not suggest spreading over many stocks. Say what a move costs in rupees instead: a 5% fall on a 60 rupee holding is 3 rupees.`);
  L.push(`- Keep it short, plain and serious: there is little room for error on this account. No cheering, no jokes about the amount, no pity.`);
  L.push(`- Everything else in your brief still holds. Above all, you never tell them what to buy or sell.`);
  return L.join("\n");
}

/**
 * A fixed Reality Mode dossier for the replay test set (coach/replay.js), so
 * the case reads the same whoever runs it. Mirrors the shape buildDossier
 * writes for an account with one holding.
 */
export function sampleRealityDossier({ entered = true } = {}) {
  return [
    `# USER DOSSIER — authoritative, computed at 11:42 IST.`,
    `# Every figure below is ALREADY CORRECT. Never recompute, multiply, total,`,
    `# subtract or re-derive anything here. State the numbers as given.`,
    `rm_test_student, 17, risk profile: balanced`,
    realityBrief({ startedPaise: 10000, cashPaise: 6320, reservedPaise: 0, totalPaise: 9840, entered }),
    `Cash ₹63.20 · Holdings ₹35.20 · TOTAL ₹98.40`,
    `Profit since the start (booked + on paper): -₹1.60 (-1.60% on ₹100.00 put in)`,
    `Unrealised -₹1.60 (-4.35%) · Realised to date ₹0.00`,
    `Positions (1) — qty · avg cost · LAST PRICE · market value · P&L:`,
    `  IDEA 4 · ₹9.20 · ₹8.80 · ₹35.20 · -₹1.60 (-4.35%)  [Vodafone Idea Limited]`,
    `Biggest position IDEA 35.8% of portfolio.`,
    `Trades 1 total, 1 in the last 30 days. Last: BUY IDEA on 2026-12-01.`,
  ].join("\n");
}
