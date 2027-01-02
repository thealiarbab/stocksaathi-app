// A watched share that left the exchange, or a fund that left the fund list, in
// the Watchlist: its name, "No longer listed" where the price stands, and the
// star that takes it off. It is drawn once: data-gone keeps the rows' observers
// and the price polling away from it.
import { icon } from "../../components/icons.js";
import { escapeAttr, escapeHtml } from "../stock/html.js";
import { rowLead2 } from "./view2.js";

export const GONE = "No longer listed";

const star = (sym, cls, mark) => `<button type="button" class="watchlist-toggle ${cls}" data-sym="${escapeAttr(sym)}" title="Remove from watchlist" aria-label="Remove from watchlist">${mark}</button>`;

/** mode: "rows" (new look), "tiles" or "cards". name and line: as in the other rows of the old look, line as HTML. */
export function goneRow(inst, mode, name, line) {
  const sym = escapeAttr(inst.symbol);
  const open = (cls) => `<div class="stock-card ${cls}" data-sym="${sym}" data-gone="1" role="button" tabindex="0" aria-label="${escapeAttr(`${inst.name}, ${GONE.toLowerCase()}`)}">`;
  if (mode === "rows") return `${open("m2-row")}${rowLead2(inst)}<span class="m2-gone"><span class="m2-quiet">${GONE}</span>${star(inst.symbol, "u-tap on", icon("save"))}</span></div>`;
  const avatar = escapeHtml(inst.logo || inst.symbol.slice(0, 3));
  if (mode === "tiles") return `${open("stock-tile")}
    <div class="tile-head">
      <div class="stock-avatar tile-avatar">${avatar}</div>
      <div class="tile-title"><div class="tile-name">${escapeHtml(name)}</div><div class="tile-sym">${line}</div></div>
    </div>
    <div class="tile-gone"><span>${GONE}</span>${star(inst.symbol, "gone-star", "★")}</div>
  </div>`;
  return `${open("")}
    <div class="stock-head">
      <div class="stock-avatar">${avatar}</div>
      <div class="stock-title"><div class="name">${escapeHtml(name)}</div><div class="sym">${line}</div></div>
      ${star(inst.symbol, "gone-star", "★")}
    </div>
    <p class="muted text-sm">${GONE}</p>
  </div>`;
}
