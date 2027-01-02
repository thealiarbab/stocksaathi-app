// formatPrice: a price always shows both decimals and is never rounded to
// whole rupees (owner's rule). formatRupees keeps its own behaviour.
import { readFileSync, readdirSync } from "node:fs";
import { formatPrice, formatQty, formatRupees, dayMovePaise } from "../js/money.js";

let failed = 0;
function eq(got, want, what) {
  if (got === want) return;
  failed++;
  console.error(`FAIL ${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}

eq(formatPrice(133570), "₹1,335.70", "Reliance close");
eq(formatPrice(86200), "₹862.00", "a whole-rupee price keeps .00");
eq(formatPrice(0), "₹0.00", "zero");
eq(formatPrice(5), "₹0.05", "five paise");
eq(formatPrice(-7400), "-₹74.00", "a fall");
eq(formatPrice(24750, { sign: true }), "+₹247.50", "a gain with its sign");
eq(formatPrice(0, { sign: true }), "₹0.00", "zero takes no plus");
eq(formatPrice(10024750), "₹1,00,247.50", "lakh grouping");
eq(formatPrice(1359000000), "₹1,35,90,000.00", "crore grouping");
eq(formatPrice(null), "—", "no price");
eq(formatPrice(NaN), "—", "not a number");
eq(formatRupees(86200), "₹862", "formatRupees is unchanged");
// The day's move is measured from yesterday's close, not from today's price.
eq(dayMovePaise(290000, -0.1131, 327000), -37000, "Bosch, 24 Dec 2026: 3,270 to 2,900");
eq(dayMovePaise(12000, 0.2, null), 2000, "no close: worked back out of the change");
eq(dayMovePaise(12000, 0, 12000), 0, "no move");
eq(dayMovePaise(12000, null, 11000), null, "no change known");

// A bonus of 2 for 5 makes 4.2 shares out of 3. The part is shown, or number
// times price is not the value beside it.
eq(formatQty(4.2), "4.2", "a part of a share");
eq(formatQty(13.333333), "13.3333", "10 shares after a bonus of 1 for 3: four decimals");
eq(formatQty(9.999999999), "10", "a rounding rest is no part");
eq(formatQty(1234567), "12,34,567", "whole shares as before");
eq(formatQty(12.5, "MF"), "12.5", "fund units as before");
eq(formatQty(100, "MF"), "100", "whole units");

// The price of one share or unit on a page goes through formatPrice (or asks for
// both decimals): "₹1,070" stood in the Markets list until 2 January 2027.
for (const f of readdirSync(new URL("../js/pages/", import.meta.url), { recursive: true }).map((x) => String(x).replace(/\\/g, "/")).filter((x) => x.endsWith(".js") && !/^admin/.test(x))) {
  const bare = readFileSync(new URL(`../js/pages/${f}`, import.meta.url), "utf8")
    .match(/formatRupees\)\(|formatRupees\((?:[\w.]*\.)?(?:price|curPrice|curPx|curNavPaise|pricePaise|avgCost|avgCostPaise|low|high|mfDelta|dayChangeVal)(?:\)|, \{ sign: true \}\))/g);
  eq(bare, null, `js/pages/${f}: a share price without both decimals`);
}

if (failed) process.exit(1);
console.log("money: formatPrice and dayMovePaise and formatQty ok, and every page shows both decimals of a share price");
