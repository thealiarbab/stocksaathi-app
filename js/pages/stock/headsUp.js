// The heads-up: one plain line before a trade, worked out on the spot from
// the student's own portfolio (coach/headsUp.js has the maths). Moved here
// from js/pages/stockDetail.js on 3 Dec 2026, word for word.
import { previewDecision } from "../../coach/biasDetectors.js";
import { pickHeadsUp } from "../../coach/headsUp.js";
import { headsUpText, hasHeadsUpCopy } from "../../coach/headsUpCopy.js";
import { markShown } from "../../components/tradeNote.js";
import { marketStatus } from "../../data/prices.js";
import { isOwner } from "../../features/preview.js";
import { logEvent } from "../../features/telemetry.js";
import { sharesBehind } from "../../data/splitDay.js";
import { getState, pricesOnWay } from "../../state.js";
import { escapeHtml } from "./html.js";
import { ui, qtySelectorHandle } from "./store.js";

// The before-trade heads-up line: keys already logged as shown on this stock
// page, and the line on screen now (so placing the order can record it).
let _hu = { symbol: null, shown: new Set(), last: null };
let _huFrame = 0;
/** A stock page was opened: start counting shown lines afresh for a new stock. */
function resetHeadsUp(symbol) {
  if (_hu.symbol !== symbol) _hu = { symbol, shown: new Set(), last: null };
}

// ---- Heads-up: the instant line before a trade (coach/headsUp.js) ---------
// It replaced the AI trade nudge (1 Dec 2026), which took ~4 s while students
// tap Confirm after ~1.8 s: 85% were never seen. This is plain maths on the
// student's own portfolio with the behaviour detectors' own limits: no server
// call. Owner accounts see it in the buy/sell panel (preview); everyone sees
// it in the Confirm box.
const hinglishOn = () => { try { return !!getState()?.settings?.hinglish; } catch { return false; } };
// A browser can opt in for QA with localStorage "ss.preview.headsup" = "1"
// (it only shows a line on the page; nothing the server protects).
const headsUpQa = () => { try { return localStorage.getItem("ss.preview.headsup") === "1"; } catch { return false; } };
const headsUpInPanel = () => (isOwner() || headsUpQa()) && !!getState()?.isAuthed;

function headsUpFor(inst, symbol, order) {
  if (!order || !getState()?.isAuthed) return null;
  if (pricesOnWay().length || sharesBehind(getState()).length) return null;      // a split this morning: price and average do not belong together yet
  try {
    const { results, facts } = previewDecision({ symbol, ...order });
    const pick = pickHeadsUp(results, facts, { hasCopy: hasHeadsUpCopy });
    if (!pick) return null;
    const name = inst.kind === "MF" ? (inst.name || symbol) : symbol;
    const text = headsUpText(pick, facts, { name, hi: hinglishOn() });
    return text ? { ...pick, text } : null;
  } catch (e) {
    console.warn("[heads-up]", e);
    return null;
  }
}

// The order the buy/sell panel describes right now. A field the student is
// typing in wins; otherwise the value the panel draws (a redraw resets
// unfocused fields to it).
// fromUi: a redraw is drawing the panel from `ui`; the quantity box on screen
// may still be the old one (e.g. the Buy box's 42 after a switch to Sell).
function panelOrder(main, inst, curPrice, holding, { fromUi = false } = {}) {
  const side = ui.side;
  if (inst.kind === "MF") {
    const nav = curPrice > 0 ? curPrice : 0;
    if (!nav) return null;
    const input = main?.querySelector?.(side === "BUY" ? "#mf-amount-input" : "#mf-redeem-input");
    const fallback = side === "BUY" ? (holding ? 1000 : 5000) : (holding ? Math.floor(holding.qty * nav / 100) : 0);
    const typed = ui.mfTyped?.side === side ? ui.mfTyped.text : null;
    const amount = input && input === document.activeElement ? parseFloat(input.value || "0") : typed != null ? parseFloat(typed || "0") : fallback;
    if (!(amount > 0)) return null;
    return { side, qty: +(amount * 100 / nav).toFixed(4), pricePaise: nav };
  }
  const qty = fromUi ? ui.qty : (qtySelectorHandle?.get?.() ?? ui.qty);
  const limit = ui.orderType === "LIMIT" ? Math.round(parseFloat(ui.limitPrice) * 100) : 0;
  const price = limit > 0 ? limit : curPrice;
  if (!(qty > 0) || !(price > 0)) return null;
  const atOpenBuy = !marketStatus().open && ui.orderType !== "LIMIT" && side === "BUY";
  return { side, qty, pricePaise: price, holdPaise: atOpenBuy ? Math.round(qty * price * 1.2) : null };
}

// Remember the line on screen; log each distinct line once per stock page.
function noteHeadsUp(symbol, side, hu, where) {
  if (!hu) { if (_hu.last?.where === where) _hu.last = null; return; }
  _hu.last = { key: hu.key, severity: hu.severity, result: hu.result, symbol, side, where };
  const k = `${where}|${side}|${hu.key}`;
  if (_hu.shown.has(k)) return;
  _hu.shown.add(k);
  logEvent("trade_headsup", symbol, { action: "shown", key: hu.key, sev: hu.severity, side, where });
}

function headsUpSlotHtml(hu, id = "os-headsup") {
  return `<div id="${id}" class="trade-nudge-slot${hu ? ` sev-${hu.severity}` : ""}" aria-live="polite"${hu ? "" : " hidden"}>
    <span class="pf-digest-label">Saathi</span>
    <span class="trade-nudge-body">${hu ? escapeHtml(hu.text) : ""}</span>
  </div>`;
}

// Patch the panel line in place after the student changes the order (never
// a redraw: only the line's class and text change).
function paintHeadsUp(main, inst, symbol, curPrice) {
  cancelAnimationFrame(_huFrame);
  _huFrame = requestAnimationFrame(() => {
    const el = main?.querySelector?.("#os-headsup");
    if (!el) return;
    const order = panelOrder(main, inst, curPrice, getState().holdings?.[symbol]);
    const hu = headsUpFor(inst, symbol, order);
    noteHeadsUp(symbol, ui.side, hu, "panel");
    if (!hu) { if (!el.hidden) el.hidden = true; return; }
    const cls = `trade-nudge-slot sev-${hu.severity}`;
    if (el.className !== cls) el.className = cls;
    const body = el.querySelector(".trade-nudge-body");
    if (body && body.textContent !== hu.text) body.textContent = hu.text;
    if (el.hidden) el.hidden = false;
  });
}

// An order went in while a line was showing for it: record that, and if the
// line was a behaviour warning, the after-trade note skips the same warning
// (the student just read it). It is still saved on the trade (bias_flags).
function headsUpPlaced(symbol, side) {
  const last = _hu.last;
  if (!last || last.symbol !== symbol || last.side !== side) return;
  if (last.result) { try { markShown(last.result); } catch {} }
  logEvent("trade_headsup", symbol, { action: "placed", key: last.key, sev: last.severity, side, where: last.where });
  _hu.last = null;
}

export { headsUpFor, noteHeadsUp, headsUpSlotHtml, headsUpPlaced, headsUpInPanel, panelOrder, paintHeadsUp, resetHeadsUp };
