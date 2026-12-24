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

// fams: getFundFamilies(), or null while the list is on its way: no counts then.
export function goalsHtml(fams) {
  const n = {};
  for (const f of fams?.all || []) { const k = fundKind(f.versions[0].inst); if (k) n[k] = (n[k] || 0) + 1; }
  const count = (g) => (fams ? funds(g.kinds.reduce((s, k) => s + (n[k] || 0), 0)) : "");
  if (isUi2()) {
    return `
      <section class="m2-sec m2-goals" aria-label="Funds by goal">
        <h2>Start from a goal</h2>
        <div class="m2-goalgrid">${FUND_GOALS.map(g => `
          <button type="button" class="m2-goal" data-fund-goal="${g.id}" data-track="m2_goal_${g.id}"><span class="gi">${icon(g.icon)}</span><b>${escapeHtml(g.name)}</b><span class="n">${count(g)}</span></button>`).join("")}</div>
      </section>
      <section class="m2-sec m2-fundsall"><h2>All funds${fams ? `<span class="n">${funds(fams.all.length)}</span>` : ""}</h2></section>`;
  }
  return `
    <h2>Start from a goal</h2>
    <div class="stocks-grid stocks-grid--cards">${FUND_GOALS.map(g => `
      <button type="button" class="stock-card" data-fund-goal="${g.id}" data-track="mf_goal_${g.id}"><span class="stock-head"><span class="stock-avatar">${icon(g.icon, { size: 20 })}</span><span class="stock-title"><b>${escapeHtml(g.name)}</b><br><span class="muted text-sm">${count(g)}</span></span></span></button>`).join("")}</div>
    <h2>All funds</h2>`;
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
    <h2>${escapeHtml(goal.name)}</h2>
    <p>${escapeHtml(goal.fact)}</p>
    <p class="muted text-sm">${facts.map(([l, v]) => `${l}: ${escapeHtml(v)}`).join("<br>")}</p>
    <div class="filter-pills">${chip("filter-pill")}</div>
    <p class="muted text-sm">${fams ? `${funds(all.length)}, A to Z. This is not a ranking.` : ""}</p>`;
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
