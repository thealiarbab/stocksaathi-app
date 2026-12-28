// =============================================================================
// DIVIDENDS: what a student gets from the shares he holds.
//
// The server decides who gets what (admin_run_dividends, migration
// 2027-01-02i): held before the ex-date, paid into the virtual cash 30 days
// after it. This file only turns its rows (public.dividend_payouts, read in
// db/sync.js, kept as state.dividends) into sums and words.
//
// Pure: scripts/test-dividends.mjs loads it in Node.
// =============================================================================
import { formatPrice, formatQty } from "../money.js";

export const KINDS = { interim: "Interim dividend", final: "Final dividend", special: "Special dividend" };
export const kindWords = (d) => KINDS[d.kind] || "Dividend";

export function fromRow(r) {
  const paid = r.status === "paid";
  return {
    id: String(r.id), symbol: r.symbol, exDate: r.ex_date, kind: r.kind, nr: Number(r.nr) || 1, qty: Number(r.qty),
    rupees: Number(r.rupees), valuePaise: Number(r.value_paise), payOn: r.pay_on, paid,
    // When the money came; for one on its way, when it will (09:16 on that day).
    ts: Date.parse(paid && r.paid_at ? r.paid_at : `${r.pay_on}T09:16:00+05:30`),
  };
}

export const paidPaise = (list) => (list || []).reduce((n, d) => n + (d.paid ? d.valuePaise : 0), 0);
export const sumPaise = (list) => list.reduce((n, d) => n + d.valuePaise, 0);
/** On their way, the next one first. */
export const coming = (list) => (list || []).filter((d) => !d.paid).sort((a, b) => a.ts - b.ts);
/** In the cash, the newest first. */
export const received = (list) => (list || []).filter((d) => d.paid).sort((a, b) => b.ts - a.ts);

/** The dividends of one share, or null when there are none. */
export function ofShare(list, symbol) {
  const own = (list || []).filter((d) => d.symbol === symbol);
  return own.length ? { coming: coming(own), paidPaise: paidPaise(own) } : null;
}

/** Rupees for one share: "₹8.50". A dividend can have a third decimal or more: "₹0.125". */
export const rateWords = (rupees) => {
  const more = (String(rupees).split(".")[1] || "").length > 2;
  return more ? `₹${rupees}` : formatPrice(Math.round(rupees * 100));
};
/** "2026-12-29" -> "29 Dec", with the year when it is another one. */
export const dayWords = (day) => {
  const year = new Date(Date.now() + 19_800_000).toISOString().slice(0, 4);
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC", ...(day.slice(0, 4) === year ? {} : { year: "numeric" }) });
};
export const sharesWords = (qty) => `${formatQty(qty)} ${Number(qty) === 1 ? "share" : "shares"}`;

/** Said on the page of the share, so that the fall on the ex-date does not look like a loss. */
export const comingWords = (d) => `Since ${dayWords(d.exDate)} the price is without a dividend of ${rateWords(d.rupees)} a share. You held ${formatQty(d.qty)} before that day, so ${formatPrice(d.valuePaise)} comes into your cash on ${dayWords(d.payOn)}.`;
