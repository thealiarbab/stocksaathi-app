// formatPrice: a price always shows both decimals and is never rounded to
// whole rupees (owner's rule). formatRupees keeps its own behaviour.
import { formatPrice, formatRupees } from "../js/money.js";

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

if (failed) process.exit(1);
console.log("money: formatPrice ok (12 checks)");
