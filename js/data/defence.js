// Companies of the defence industry. The exchange's own list, the Nifty India
// Defence index, written by scripts/build-universe.mjs (daily). Do not edit the
// list by hand. "Infrastructure" holds most of them beside ports and roads, so
// a search for defence shares cannot go by that word.
export const DEFENCE_AS_OF = "2026-12-28";
const DEFENCE = new Set("AEQUS APOLLO ASTRAMICRO AXISCADES BDL BEL BEML BHARATFORG CENTUM COCHINSHIP DATAPATTNS DYNAMATECH GRSE HAL MAZDOCK MIDHANI MTARTECH PARAS SIGMAADV SOLARINDS UNIMECH ZENTEC".split(" "));

/** A company of that list, or a smaller one that says it in its name. */
export const isDefence = (inst) => inst?.kind === "EQUITY"
  && (DEFENCE.has(inst.symbol) || /\bdefen[cs]e\b|\baerospace\b|\bshipbuild/i.test(inst.name || ""));
