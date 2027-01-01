// =============================================================================
// ADMIN · MARKETS: dividends. The list is read from NSE every day
// (scripts/sync_dividends.py) and paid by the database 30 days after the
// ex-date. Here: what is on its way, what waits for an amount, and the amount
// entered by hand. His number stands for the whole day; for a day that is paid
// already the difference comes in or goes out.
//
// Data: /api/ai?op=admin-dividends, buttons go to op=admin-dividends-set (both
// admin_dividend_by_hand(), migration 2027-01-08k). First it is asked what would
// happen ("dry"), then the owner says yes.
// =============================================================================
import { escapeHtml } from "./adminCharts.js";
import { formatPrice } from "../money.js";
import { rateWords } from "../data/dividends.js";

const e = escapeHtml;
const dayText = (d) => new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const students = (n) => `${Number(n || 0).toLocaleString("en-IN")} ${Number(n) === 1 ? "student" : "students"}`;

/** The question before an amount is entered, from the database's own count. */
export function askText(d) {
  const rs = Number(d.rupees), head = `${d.symbol}, ${dayText(d.day)}: `;
  const what = rs > 0 ? `${rateWords(rs)} a share, for the whole day. ` : "no dividend. ";
  const moves = d.paid_before
    ? `It is paid already, so it is put right: ${[Number(d.in_paise) > 0 ? `${formatPrice(Number(d.in_paise))} comes in` : "", Number(d.out_paise) > 0 ? `${formatPrice(Number(d.out_paise))} goes out` : ""].filter(Boolean).join(", ") || "no money moves"}, ${students(d.students)}.${Number(d.short) > 0 ? ` ${students(d.short)} ${Number(d.short) === 1 ? "has" : "have"} too little cash and ${Number(d.short) === 1 ? "keeps" : "keep"} the rest.` : ""}`
    : rs > 0 ? `${students(d.students)}, ${formatPrice(Number(d.in_paise))} in all, in the cash on ${dayText(d.pay_on)}.` : "Nobody gets money for it.";
  return `${d.ask ? d.ask + "\n\n" : ""}${head}${what}${moves} Enter it?`;
}

const waits = (r) => r.rupees == null || !!r.doubt;
const rowHtml = (r) => `<div class="flex gap-2 wrap items-center"><b>${e(r.symbol)}</b><span>${e(dayText(r.day))}</span>
  <span>${r.rupees == null ? "no clear amount" : `${e(rateWords(Number(r.rupees)))} a share`}</span>
  <span class="muted">${waits(r) ? e(r.doubt || r.words) : `${e(students(r.students))}, ${e(formatPrice(Number(r.paise)))}, ${r.done ? "paid" : "comes"} on ${e(dayText(r.pay_on))}`}${r.by_hand ? ", entered by hand" : ""}</span>
  ${r.by_hand && !r.done ? `<button type="button" class="btn btn-ghost btn-sm" data-out="${e(r.symbol)}" data-day="${e(r.day)}">Take out</button>` : ""}</div>`;

/** What waits for an amount stands open, the rest behind a line with its sum. */
export function listHtml(rows) {
  const block = (title, l) => (l.length ? `<details><summary>${title}: ${l.length}, ${formatPrice(l.reduce((n, r) => n + Number(r.paise || 0), 0))}</summary>${l.map(rowHtml).join("")}</details>` : "");
  const open = rows.filter((r) => waits(r) && !r.done), mine = rows.filter((r) => r.by_hand && !r.done), rest = rows.filter((r) => !open.includes(r) && !mine.includes(r));
  return open.map(rowHtml).join("") + mine.map(rowHtml).join("") + block("On their way", rest.filter((r) => !r.done)) + block("Paid", rest.filter((r) => r.done))
    || `<div class="muted text-sm">No dividends yet.</div>`;
}

export function renderDividendsCard(host, { adminGet, adminPost }) {
  host.innerHTML = `
    <style>.dvd { margin-bottom: var(--sp-3); } .dvd .input { width: auto; } .dvd [data-list] { display: grid; gap: var(--sp-2); margin-top: var(--sp-2); }</style>
    <div class="card dvd">
      <h3>Dividends</h3>
      <p class="muted text-sm">They come from NSE's list and are paid 30 days after the ex-date. Enter an amount when a line is not clear or was wrong: rupees a share, all lines of that day together. 0 means no dividend.</p>
      <form class="flex gap-2 wrap items-center">
        <input class="input" name="symbol" placeholder="Symbol" aria-label="Symbol" autocomplete="off" maxlength="30" required />
        <input class="input" name="day" type="date" aria-label="Ex-date" required />
        <input class="input" name="rupees" inputmode="decimal" pattern="[0-9]{1,6}(\\.[0-9]{1,6})?" size="8" placeholder="8.50" aria-label="Rupees a share" required />
        <button class="btn btn-primary btn-sm">Enter</button>
      </form>
      <div class="text-sm" data-say role="status"></div>
      <div data-list></div>
    </div>`;
  const form = host.querySelector("form"), say = host.querySelector("[data-say]"), list = host.querySelector("[data-list]");
  let busy = false;
  const send = async (work) => {
    if (busy) return;
    busy = true;
    try {
      const d = await work();
      if (d.rows) list.innerHTML = listHtml(d.rows);
      say.textContent = d.ok ? d.done || "" : d.why || "Not taken.";
    } catch (err) { say.textContent = String(err.message || err); }
    busy = false;
  };
  const post = (body) => adminPost("/api/ai?op=admin-dividends-set", body);
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const b = { symbol: form.elements.symbol.value.trim().toUpperCase(), day: form.elements.day.value, rupees: form.elements.rupees.value.trim() };
    send(async () => {
      const would = await post({ ...b, dry: true });
      if (!would.ok) return would;
      if (!confirm(askText(would))) return { ok: true, done: "Nothing was entered." };
      const d = await post({ ...b, sure: true });
      if (d.ok) form.reset();
      return { ...d, done: "Entered." };
    });
  });
  list.addEventListener("click", (ev) => {
    const out = ev.target.closest("[data-out]");
    if (out) send(async () => ({ ...(await post({ symbol: out.dataset.out, day: out.dataset.day, remove: true })), done: "Taken out. NSE's own lines of that day count again after its list is read." }));
  });
  send(() => adminGet("/api/ai?op=admin-dividends"));
}
