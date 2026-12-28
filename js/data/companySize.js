// Large, mid or small: the 1st to 100th, the 101st to 250th and all other
// companies by market value, as AMFI's list says twice a year
// (scripts/company-sizes.mjs writes it into universeFull.json).

/** "large" | "mid" | "small", or null for a fund or when it is not known.
 *  Lists from before 29 December 2026 also have "mega" and "micro". */
export function sizeOf(inst) {
  const b = inst?.capBucket || inst?.cap_bucket;
  return b === "mega" ? "large" : b === "micro" ? "small" : b === "large" || b === "mid" || b === "small" ? b : null;
}
export const SIZE_WORD = { large: "Large cap", mid: "Mid cap", small: "Small cap" };
