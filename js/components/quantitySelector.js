// =============================================================================
// QUANTITY SELECTOR — Unified sell/buy quantity UX.
// Stepper + slider + 25/50/75/100% quick-fill (max = holding on SELL, cash-based
// for BUY). Prevents "accidental sell-all" by never defaulting to max.
//
// The box is built once and then patched. It used to rebuild its whole HTML on
// every change, and the stock page mounted a new one on every redraw (each
// 12 s price poll), so the button under the user's finger kept being replaced:
// 359 angry taps on 25% / 50% / 75% / Max in the week to 3 Dec 2026. The page
// now keeps the box across redraws (data-keep, see morph.js) and calls
// update() with the new price, cash and side.
// =============================================================================

import { formatQty, formatRupees } from "../money.js";

/**
 * Render a quantity selector into a container. Returns
 * { el, get, set, update, short, destroy }.
 * @param container HTMLElement
 * @param opts {
 *   side: "BUY" | "SELL",
 *   kind: "EQUITY" | "ETF" | "MF",
 *   pricePaise: number,
 *   cashPaise: number,
 *   holdingQty: number,
 *   explainShort?: boolean  signed-in accounts only (a visitor has no cash of their own)
 *   priceNote?: string   said after the price when cash does not cover one
 *                        share (e.g. the 20% held on an at-the-open order)
 *   onChange: (qty) => void
 * }
 * update(opts) takes the same fields and repaints in place; it never calls
 * onChange. The handle also has short(): true when cash does not cover one
 * whole share (BUY, stocks and ETFs). The box then says so in words, with a
 * link to the stocks the cash can buy, instead of a stepper stuck on 0.
 */
export function mountQuantitySelector(container, firstOpts) {
  const opts = { ...firstOpts };
  const state = {
    qty: opts.initialQty != null ? opts.initialQty : (opts.kind === "MF" ? 0.5 : 1),
  };

  const min = opts.kind === "MF" ? 0.01 : 1;
  const step = opts.kind === "MF" ? 0.1 : 1;
  const fixedDp = opts.kind === "MF" ? 2 : 0;

  let maxQty = 0;
  let short = false;
  let built = null;            // "short" | "full": which markup is in the container
  let input, slider, maxEl, whyEl, quick = [];

  function computeMax() {
    if (opts.side === "SELL") return opts.holdingQty || 0;
    if (!(opts.pricePaise > 0)) return 0;
    return Math.floor((opts.cashPaise / opts.pricePaise) * 100) / 100;
  }

  function roundQty(v) {
    if (opts.kind === "MF") return Math.round(v * 100) / 100;
    return Math.floor(v);
  }

  function clamp(v) {
    if (!Number.isFinite(v) || v < min) return min;
    if (maxQty && v > maxQty) return roundQty(maxQty);
    return roundQty(v);
  }

  // Is there at least one whole unit to pick? If not, the quick buttons and
  // the slider have nothing to do: they are switched off and the box says why.
  function canFill() { return roundQty(maxQty) >= min; }

  function whyNot() {
    if (opts.side === "SELL") return "You hold none of this to sell.";
    if (!(opts.pricePaise > 0)) return "Waiting for a price.";
    return opts.kind === "MF" ? "Your cash does not cover this." : "Your cash covers less than one share.";
  }

  function measure() {
    maxQty = computeMax();
    // Shares are bought whole. Cash that does not cover one share used to leave
    // the stepper on 0 with no reason given, and the order then failed with
    // "Enter a valid quantity."
    short = !!opts.explainShort && opts.side === "BUY" && opts.kind !== "MF" && opts.pricePaise > 0 && maxQty < min;
    if (short) state.qty = 0;
  }

  function buildShort() {
    const cash = Math.max(0, Math.floor(opts.cashPaise || 0));
    const cashRupees = Math.floor(cash / 100);
    container.innerHTML = `
      <label class="label">Quantity</label>
      <div class="info-msg qty-short" role="status">
        <strong>One share needs ${formatRupees(opts.pricePaise, { showDecimals: true })}</strong>${opts.priceNote ? ` ${opts.priceNote}` : ""}.
        You have ${formatRupees(cash, { showDecimals: true })} in cash, and shares are bought whole.
        ${cashRupees >= 1 ? `<a class="qty-short-link" href="/stocks?q=${encodeURIComponent(`under ${cashRupees}`)}">See stocks under ₹${cashRupees.toLocaleString("en-IN")}</a>` : ""}
      </div>
    `;
    built = "short";
  }

  function buildFull() {
    container.innerHTML = `
      <label class="label" for="qty-input">Quantity</label>
      <div class="qty-stepper">
        <button type="button" data-step="-${step}" aria-label="Decrease">−</button>
        <input class="input" type="number" min="${min}" step="${step}" value="${state.qty.toFixed(fixedDp)}" id="qty-input" inputmode="decimal" />
        <button type="button" data-step="+${step}" aria-label="Increase">+</button>
      </div>

      <div class="qty-slider-wrap">
        <input type="range" class="qty-slider" min="${min}" max="${min}" step="${step}"
               value="${state.qty}" id="qty-slider" aria-label="Quantity slider" />
        <div class="flex justify-between" style="font-size: var(--text-11); color: var(--text-dim); margin-top: 4px;">
          <span>${min}</span>
          <span data-qty-max></span>
        </div>
      </div>

      <div class="qty-quick-row">
        <button type="button" class="qty-quick" data-pct="25">25%</button>
        <button type="button" class="qty-quick" data-pct="50">50%</button>
        <button type="button" class="qty-quick" data-pct="75">75%</button>
        <button type="button" class="qty-quick" data-pct="100"></button>
      </div>
      <div class="qty-why" role="status" hidden></div>
    `;
    built = "full";
    input = container.querySelector("#qty-input");
    slider = container.querySelector("#qty-slider");
    maxEl = container.querySelector("[data-qty-max]");
    whyEl = container.querySelector(".qty-why");
    quick = [...container.querySelectorAll("[data-pct]")];

    input.addEventListener("input", (e) => {
      const v = parseFloat(e.target.value);
      if (Number.isFinite(v)) {
        state.qty = clamp(v);
        paint();                       // leaves the field being typed in alone
        opts.onChange?.(state.qty);
      }
    });
    // Tidy the typed number only on blur/commit, to avoid fighting the typing.
    input.addEventListener("change", (e) => setQty(parseFloat(e.target.value), { writeInput: true }));
    slider.addEventListener("input", (e) => setQty(parseFloat(e.target.value)));

    container.querySelectorAll("[data-step]").forEach(btn => {
      btn.style.touchAction = "manipulation";
      btn.addEventListener("click", () => setQty(state.qty + parseFloat(btn.dataset.step), { writeInput: true }));
    });
    quick.forEach(btn => {
      btn.style.touchAction = "manipulation";
      btn.addEventListener("click", () => {
        if (canFill()) setQty(maxQty * parseFloat(btn.dataset.pct) / 100, { writeInput: true });
      });
    });
  }

  // Make the box show the current numbers, touching only what differs.
  function paint({ writeInput = false } = {}) {
    if (built !== "full") return;
    const ok = canFill();
    const shown = state.qty.toFixed(fixedDp);
    if ((writeInput || document.activeElement !== input) && input.value !== shown) input.value = shown;
    const sliderMax = String(Math.max(min, maxQty));
    if (slider.max !== sliderMax) slider.max = sliderMax;
    if (parseFloat(slider.value) !== state.qty) slider.value = state.qty;
    slider.disabled = !ok;

    const maxLabel = maxQty > 0
      ? `Max: ${formatQty(opts.kind === "MF" ? maxQty : Math.floor(maxQty), opts.kind)}${opts.side === "SELL" ? " held" : ""}`
      : "No headroom";
    if (maxEl.textContent !== maxLabel) maxEl.textContent = maxLabel;

    // Lit = the button whose own result is the quantity now. Measuring the
    // quantity against the raw max lit the wrong one: cash for 38.98 shares
    // means Max gives 38, which is 97% of 38.98, so "75%" lit up after a tap
    // on Max.
    let preset = 0;
    if (ok) for (const pct of [25, 50, 75, 100]) if (clamp(maxQty * pct / 100) === state.qty) preset = pct;
    for (const btn of quick) {
      const pct = parseFloat(btn.dataset.pct);
      btn.classList.toggle("active", preset === pct);
      btn.disabled = !ok;
      if (pct === 100) {
        const label = opts.side === "SELL" ? "All" : "Max";
        if (btn.textContent !== label) btn.textContent = label;
      }
    }
    const why = ok ? "" : whyNot();
    if (whyEl.textContent !== why) whyEl.textContent = why;
    whyEl.hidden = ok;
  }

  function setQty(v, { silent = false, writeInput = false } = {}) {
    state.qty = clamp(v);
    paint({ writeInput });
    if (!silent) opts.onChange?.(state.qty);
  }

  function draw() {
    measure();
    if (short) { buildShort(); return; }
    if (built !== "full") buildFull();
    paint();
  }

  draw();

  return {
    el: container,
    get: () => state.qty,
    set: (v) => { if (!short) setQty(v, { writeInput: true }); },
    // New price, cash, side or holding from the page: same box, new numbers.
    update: (next = {}) => {
      Object.assign(opts, next);
      if (next.initialQty != null) state.qty = next.initialQty;
      draw();                          // measure() puts it back to 0 if cash is short
    },
    short: () => short,
    destroy: () => { container.innerHTML = ""; built = null; },
  };
}
