// The top of the Mutual funds tab: the eight goals, or one goal opened.
// Drawn for both looks; the list of funds below it belongs to ../stocks.js,
// which also handles every tap:
//   [data-fund-goal="grow"]  opens a goal        [data-fund-back]   closes it
//   [data-fund-kind="flexi"] one kind of a goal  [data-fund-retry]  loads the list again
import { icon } from "../../components/icons.js";
import { escapeHtml } from "../stock/html.js";
import { FUND_GOALS, fundKind, goalFunds, kindWord, riskRange } from "../../data/funds.js";
import { isUi2 } from "../../features/ui2.js";

const num = (n) => Number(n).toLocaleString("en-IN");
const funds = (n) => `${num(n)} ${n === 1 ? "fund" : "funds"}`;

// One word a day about funds: seven in turn, counted from 1 January 2026 in India time.
export const FUND_WORDS = [
  ["NAV", "The price of one unit of a fund. It is worked out once a day, after the market closes."],
  ["Direct plan", "The same fund bought straight from the fund house. No distributor commission is part of its yearly cost."],
  ["Regular plan", "The same fund bought through a distributor. A commission is part of its yearly cost, so its price is a little lower."],
  ["Units", "What you own in a fund. Rupees put in, divided by the NAV, gives the units, to 4 decimals."],
  ["Growth option", "The fund keeps what it earns, so the NAV rises over time."],
  ["Payout option (IDCW)", "The fund pays some of its value out to holders from time to time, and the NAV drops by that amount."],
  ["Index fund", "A fund that buys every company in a list such as the Nifty 50."],
];
export function fundWordNo(now = Date.now()) {
  return Math.floor((now + 19800000) / 86400000 - Date.UTC(2026, 0, 1) / 86400000) % FUND_WORDS.length;
}
function wordHtml() {
  const n = fundWordNo(), [word, meaning] = FUND_WORDS[n];
  return `
      <section class="m2-sec" aria-label="Fund word of the day">
        <h2>Fund word of the day</h2>
        <a class="m2-word" href="/learn/mutual-funds-for-beginners-india" data-track="m2_fund_word"><b>${escapeHtml(word)}</b><span>${escapeHtml(meaning)}</span><small>Tomorrow: ${escapeHtml(FUND_WORDS[(n + 1) % FUND_WORDS.length][0])}</small></a>
      </section>`;
}

// fams: getFundFamilies(), or null while the list is on its way: no counts then.
export function goalsHtml(fams) {
  const n = {};
  for (const f of fams?.all || []) { const k = fundKind(f.versions[0].inst); if (k) n[k] = (n[k] || 0) + 1; }
  const count = (g) => (fams ? funds(g.kinds.reduce((s, k) => s + (n[k] || 0), 0)) : "");
  if (isUi2()) {
    return `
      <section class="m2-sec m2-goals" aria-label="Funds by goal">
        <h2>Start from a goal<span class="n">${FUND_GOALS.length} goals</span></h2>
        <div class="m2-goalgrid">${FUND_GOALS.map(g => `
          <button type="button" class="m2-goal" data-fund-goal="${g.id}" data-track="m2_goal_${g.id}"><span class="gi">${icon(g.icon)}</span><b>${escapeHtml(g.name)}</b><span class="n">${count(g)}</span></button>`).join("")}</div>
      </section>
      ${wordHtml()}
      <section class="m2-sec m2-fundsall"><h2>All funds${fams ? `<span class="n">${funds(fams.all.length)}</span>` : ""}</h2></section>`;
  }
  return `
    <h2 class="mf-h">Start from a goal</h2>
    <div class="mf-goals">${FUND_GOALS.map(g => `
      <button type="button" class="mf-goal" data-fund-goal="${g.id}" data-track="mf_goal_${g.id}"><span class="stock-avatar">${icon(g.icon, { size: 20 })}</span><span><b>${escapeHtml(g.name)}</b><span class="muted text-sm">${count(g)}</span></span></button>`).join("")}</div>
    <h2 class="mf-h">All funds</h2>`;
}

// One goal: what these funds are, then a chip for each kind.
export function goalHtml(fams, goal, kind) {
  const all = fams ? goalFunds(fams, goal) : [];
  const risk = riskRange(all);
  const facts = [["Usually held for", goal.held], ["Price swings", goal.swings], ["Locked in", goal.locked], ["Risk label on these funds", risk]].filter(f => f[1]);
  const here = new Set(all.map(f => fundKind(f.versions[0].inst)));
  const kinds = goal.kinds.filter(k => here.has(k));
  const chip = (cls) => kinds.length < 2 ? "" : ["all", ...kinds].map(k =>
    `<button type="button" class="${cls}${k === kind ? (cls === "u-chip" ? " on" : " active") : ""}" data-fund-kind="${k}" aria-pressed="${k === kind}">${k === "all" ? "All" : escapeHtml(kindWord(k))}</button>`).join("");
  if (isUi2()) {
    return `
      <div class="m2-goalhead">
        <div class="say"><span class="gi">${icon(goal.icon)}</span><p>${escapeHtml(goal.fact)}</p></div>
        <dl>${facts.map(([l, v]) => `<div><dt>${l}</dt><dd>${escapeHtml(v)}</dd></div>`).join("")}</dl>
        <h2>The funds<span class="n">A to Z, not a ranking</span></h2>
        ${kinds.length > 1 ? `<div class="m2-kinds">${chip("u-chip")}</div>` : ""}
      </div>`;
  }
  return `
    <p><button type="button" class="btn btn-ghost btn-sm" data-fund-back>${icon("back", { size: 16 })} All goals</button></p>
    <h2 class="mf-h">${escapeHtml(goal.name)}</h2>
    <p>${escapeHtml(goal.fact)}</p>
    <dl class="mf-facts">${facts.map(([l, v]) => `<div><dt>${l}</dt><dd>${escapeHtml(v)}</dd></div>`).join("")}</dl>
    <div class="filter-pills">${chip("filter-pill")}</div>
    <p class="muted text-sm mf-note">${fams ? `${funds(all.length)}, A to Z. This is not a ranking.` : ""}</p>`;
}

// Where the list stands until it is here.
export function fundsWait(failed) {
  return failed
    ? `<div class="empty-state"><h3>The funds did not load</h3><p>Your money and orders are not affected.</p><p><button type="button" class="btn btn-primary btn-sm" data-fund-retry>Try again</button></p></div>`
    : `<div class="empty-state" role="status"><p class="muted">Loading the fund list…</p></div>`;
}

// Under the last row.
export function fundsFoot(goal) {
  return `<p class="${isUi2() ? "m2-note" : "muted text-sm"}">${goal
    ? "Every fund can lose money. The facts above describe the kind of fund, not any one of them."
    : "One row is one fund. Direct or Regular, and growth or payout, are chosen on the fund's page."}</p>`;
}
