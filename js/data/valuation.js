// =============================================================================
// VALUATION: the price a holding is valued at, and what the holdings are worth.
//
// Every screen that shows the account's total, its holdings value or its
// profit on paper goes through these functions: the portfolio page, the nav
// pill and the menu drawer (through state.js), the coach and the report card.
// Two copies of this rule drifted once: the drawer valued every holding at what
// was paid for it while the page used real prices, so on 2 Dec 2026 the drawer
// said Rs 98,040 and the page Rs 1,04,049.83 for the same account.
//
// No imports on purpose: scripts/test-valuation.mjs runs it under plain Node.
// =============================================================================

/** A quote that is a real price. The chart walk ("synthetic") never is. */
export function isRealQuote(q) {
  return !!q && q.source !== "synthetic" && Number.isFinite(q.pricePaise) && q.pricePaise > 0;
}

/**
 * A fund's NAV in paise, with the four decimals AMFI gives (11.2349 rupees is
 * 1123.49 paise). Cut to whole paise it moved in steps: 11.2349 to 11.2451 read
 * +0.18% instead of +0.09%, and most liquid funds stood still. The pages round
 * when they write a price; nothing is counted from the rounded one. null: none.
 */
export function navToPaise(nav) {
  return typeof nav === "number" && nav > 0 ? Math.round(nav * 10000) / 100 : null;
}

/**
 * The price a holding is valued at: the first real quote in `quotes`, of any
 * age (an hours-old quote or an end-of-day row is still a real price), else a
 * fund's published NAV, else null. null means there is no real price at all,
 * and only then is the holding counted at what was paid for it.
 */
export function pickPricePaise(quotes, navPaise = null) {
  for (const q of quotes || []) if (isRealQuote(q)) return q.pricePaise;
  return Number.isFinite(navPaise) && navPaise > 0 ? navPaise : null;
}

/**
 * One holding at a price. Unpriced: valued at cost, profit unknown (null),
 * never an invented price and never zero (zero reads as losing all of it).
 */
export function valueHolding(h, pxPaise) {
  const qty = Number(h?.qty) || 0;
  const avg = Number(h?.avgCostPaise) || 0;
  const priced = Number.isFinite(pxPaise) && pxPaise > 0;
  return {
    priced,
    valuePaise: Math.round(qty * (priced ? pxPaise : avg)),
    plPaise: priced ? Math.round((pxPaise - avg) * qty) : null,
  };
}

/**
 * All holdings. `priceOf(sym)` returns the price from pickPricePaise.
 * valuePaise counts unpriced holdings at cost; paperPaise is the profit on
 * the priced ones only.
 */
export function valueHoldings(holdings, priceOf) {
  let valuePaise = 0, paperPaise = 0, unpriced = 0;
  for (const [sym, h] of Object.entries(holdings || {})) {
    const v = valueHolding(h, priceOf(sym));
    valuePaise += v.valuePaise;
    if (v.priced) paperPaise += v.plPaise;
    else unpriced++;
  }
  return { valuePaise, paperPaise, unpriced };
}

/** The account's total: free cash + holdings + cash held for pending BUY orders. */
export function accountValuePaise({ cashPaise = 0, holdingsPaise = 0, reservedPaise = 0 }) {
  return (Number(cashPaise) || 0) + (Number(holdingsPaise) || 0) + (Number(reservedPaise) || 0);
}
