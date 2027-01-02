// =============================================================================
// ADMIN · MARKETS: splits and bonuses that are not in NSE's list. Those of shares
// that trade only at BSE come in by themselves (split_watch(), migration
// 2027-01-06a); the form is for one that nobody names.
//
// Data: /api/ai?op=admin-share-events, buttons go to op=admin-share-events-set
// (both admin_share_event_by_hand(), migration 2027-01-02h). The database takes
// a ratio for a day that has passed only when the closes say the same.
// =============================================================================
import { escapeHtml } from "./adminCharts.js";

const e = escapeHtml;
const dayText = (d) => new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const fields = ["symbol", "day", "before", "after"];

export function renderSplitsCard(host, { adminGet, adminPost }) {
  host.innerHTML = `
    <style>.spl { margin-bottom: var(--sp-3); } .spl .input { width: auto; } .spl [data-list] { display: grid; gap: var(--sp-2); margin-top: var(--sp-2); }</style>
    <div class="card spl">
      <h3>Splits and bonuses of BSE shares</h3>
      <p class="muted text-sm">They come in by themselves on their day, when Yahoo names one and our own prices show it. Charts follow with the next daily run.</p>
      <div data-list></div>
      <details>
      <summary class="text-sm">Enter one by hand</summary>
      <p class="muted text-sm">Only for one that is missing: symbol, day and ratio. A bonus of 1 for 2 is "2 become 3".</p>
      <form class="flex gap-2 wrap items-center">
        <input class="input" name="symbol" placeholder="Symbol" aria-label="Symbol" autocomplete="off" maxlength="30" required />
        <input class="input" name="day" type="date" aria-label="Day of the split" required />
        <input class="input" name="before" inputmode="numeric" pattern="[0-9]{1,4}" size="4" placeholder="1" aria-label="Shares before" required />
        <span>become</span>
        <input class="input" name="after" inputmode="numeric" pattern="[0-9]{1,4}" size="4" placeholder="10" aria-label="Shares after" required />
        <button class="btn btn-primary btn-sm">Enter</button>
      </form>
      </details>
      <div class="text-sm" data-say role="status"></div>
    </div>`;
  const form = host.querySelector("form"), say = host.querySelector("[data-say]"), list = host.querySelector("[data-list]");
  let busy = false;
  const draw = (d) => {
    const gaps = (d.gaps || []).map((g) => `<div>${e(g.symbol)} moved by ${e(Number(g.times).toFixed(2))} times on ${e(dayText(g.day))}, with nothing on file.</div>`).join("");
    const rows = (d.rows || []).map((r) => `<div class="flex gap-2 wrap items-center"><b>${e(r.symbol)}</b><span>${e(dayText(r.day))}</span><span>${e(r.subject)}</span>
      <span class="muted">${r.done ? `done, ${e(r.holdings)} ${r.holdings === 1 ? "holding" : "holdings"} changed` : "waits for its day"}</span>
      ${r.done ? "" : `<button type="button" class="btn btn-ghost btn-sm" data-out="${e(r.symbol)}" data-day="${e(r.day)}">Take out</button>`}</div>`).join("");
    if (gaps) host.querySelector("details").open = true;
    list.innerHTML = gaps + (rows || `<div class="muted text-sm">None yet.</div>`);
  };
  const send = async (body, done) => {
    if (busy) return;
    busy = true;
    try {
      const d = body ? await adminPost("/api/ai?op=admin-share-events-set", body) : await adminGet("/api/ai?op=admin-share-events");
      draw(d);
      say.textContent = d.ok ? done : d.why || "Not taken.";
      if (d.ok && body && !body.remove) form.reset();
    } catch (err) { say.textContent = String(err.message || err); }
    busy = false;
  };
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const b = Object.fromEntries(fields.map((k) => [k, form.elements[k].value.trim()]));
    b.symbol = b.symbol.toUpperCase(); b.before = Number(b.before); b.after = Number(b.after);
    if (!confirm(`${b.symbol}, ${dayText(b.day)}: ${b.before} become ${b.after}. Every holding and waiting order of it is changed on that day. Enter it?`)) return;
    send(b, "Entered.");
  });
  list.addEventListener("click", (ev) => {
    const out = ev.target.closest("[data-out]");
    if (out) send({ symbol: out.dataset.out, day: out.dataset.day, remove: true }, "Taken out.");
  });
  send(null, "");
}
