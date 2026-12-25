// New look: a guide's tables as drawings. Only what stands in the table is
// drawn, and the table itself is one tap away.
import { escapeHtml as esc } from "../stock/html.js";
import { icon } from "../../components/icons.js";
import { dress } from "./parts.js";

const CELL = /^([-+])?(₹)?([\d,]+(?:\.\d+)?)\s?(%|crore|points|sessions|days)?(?: so far| \(so far\))?$/;
const cell = (s) => { const m = CELL.exec(String(s).replace(/\u2212/g, "-").trim()); return m ? { v: Number(m[3].replace(/,/g, "")) * (m[1] === "-" ? -1 : 1), u: (m[2] || "") + (m[4] || "") } : null; };
const DAY = /^(\d{1,2} [A-Z][a-z]{2} \d{4})(?!:)/;
const dayOf = (s) => { const m = DAY.exec(s); return m ? Date.parse(m[1] + " UTC") : NaN; };

/** What a table can be drawn as. */
export function kindOf({ head, rows }) {
  const name = /^rank$/i.test(head[0]) ? 1 : 0, cols = [];
  for (let c = name + 1; c < head.length; c++) {
    const got = rows.map((r) => (r[c] ? cell(r[c]) : null)), full = got.filter(Boolean);
    if (rows.every((r, i) => !r[c] || got[i]) && full.length >= 3 && full.every((x) => x.u === full[0].u)) cols.push({ c, u: full[0].u, got });
  }
  const t = rows.map((r) => dayOf(r[0]));
  if (head[0] === "Date" && cols.length && rows.length > 4 && t.every((x, i) => Number.isFinite(x) && (!i || x > t[i - 1]))) {
    const money = cols.filter((x) => x.u === "₹"), use = money.length ? money : cols.slice(0, 1);
    if (use.every((x) => x.got.every(Boolean))) return { kind: "line", t, cols: use.slice(0, 3) };
  }
  if (cols.length) return { kind: "bars", name, cols: cols.slice(0, 4) };
  if (t.every(Number.isFinite)) return { kind: "days" };
  if (head.length === 3) return { kind: "pair" };
  if (head.length === 2) return { kind: "list" };
  return { kind: "table" };
}

const isNum = (s) => /^[-+₹\u2212]?[\d₹]/.test(s) && s.length < 22 && !/[a-z]{4}/i.test(s.replace(/crore|lakh|days|years|sessions/g, ""));
function table({ head, rows, note }) {
  const right = head.map((_, i) => i > 0 && rows.every((r) => !r[i] || isNum(r[i]) || r[i].length < 3));
  return `<figure class="l-fig n-fig"><div class="l-tab" tabindex="0" role="region" aria-label="${esc("Table: " + head.join(", ")).replace(/"/g, "&quot;")}"><table class="n${head.length}">
    <thead><tr>${head.map((h, i) => `<th scope="col"${right[i] ? ' class="l-r"' : ""}>${esc(h)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((r) => `<tr>${r.map((c, i) => (i ? `<td${right[i] ? ' class="l-r"' : ""}>${esc(c)}</td>` : `<th scope="row">${esc(c)}</th>`)).join("")}</tr>`).join("")}</tbody></table></div>
    ${head.length > 3 ? `<p class="l-slide">Slide the table sideways to see all ${head.length} columns.</p>` : ""}${note ? `<figcaption>${esc(note)}</figcaption>` : ""}</figure>`;
}

function barRows({ rows }, k, col, all) {
  const v = col.got.map((x) => (x ? x.v : 0)), max = Math.max(...v.map(Math.abs)) || 1, neg = v.some((x) => x < 0), few = rows.length > 9 && !all ? 8 : rows.length;
  return rows.slice(0, few).map((r, i) => (col.got[i]
    ? `<li><span class="n-bl">${esc(r[k.name])}</span><b class="n-bv u-num">${esc(r[col.c])}</b><span class="n-bar${neg ? " n-both" : ""}"><i class="${v[i] < 0 ? "n-neg" : ""}" data-fx="width:${Math.max(0.8, (Math.abs(v[i]) / max) * (neg ? 50 : 100)).toFixed(1)}%"></i></span></li>`
    : `<li class="n-split">${esc(r[k.name])}</li>`)).join("");
}

/** The day, and what happened on it when the table says so in its last column. */
const whenOf = ({ head, rows }, i) => { const c = head.length - 1; return rows[i][0] + (rows.some((r) => r[c] && !cell(r[c])) && rows[i][c] ? ": " + rows[i][c] : ""); };
const H = 150, W = 300;
const span = (k) => { const v = k.cols.flatMap((c) => c.got.map((x) => x.v)), lo = Math.min(...v), hi = Math.max(...v); return { lo, hi: hi === lo ? lo + 1 : hi }; };
const yOf = (x, { lo, hi }) => 6 + ((hi - x) / (hi - lo)) * (H - 12);
function lineFig(b, k) {
  const { head, rows } = b, a = k.t[0], z = k.t[k.t.length - 1], s = span(k), last = rows.length - 1;
  const d = (c) => c.got.map((x, i) => `${i ? "L" : "M"}${(((k.t[i] - a) / (z - a)) * W).toFixed(1)} ${yOf(x.v, s).toFixed(1)}`).join("");
  return `<div class="n-lf"><p class="n-when" data-when>${esc(whenOf(b, last))}</p>
    <div class="n-keys">${k.cols.map((c, i) => `<span class="n-k${i}"><small>${esc(head[c.c])}</small><b class="u-num" data-v="${c.c}">${esc(rows[last][c.c])}</b></span>`).join("")}</div>
    <div class="n-plot" role="img" aria-label="${esc(`${k.cols.map((c) => head[c.c]).join(" and ")}, from ${rows[0][0]} to ${rows[last][0]}. The table has every number.`).replace(/"/g, "&quot;")}"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><path class="n-land" d="${d(k.cols[0])}V${H}H0Z"/>${k.cols.map((c, i) => `<path class="n-ln n-k${i}" d="${d(c)}"/>`).reverse().join("")}</svg><i class="n-cur" data-fx="left:100%"></i>${k.cols.map((c, i) => `<i class="n-dot n-k${i}" data-c="${i}" data-fx="left:100%;top:${((yOf(c.got[last].v, s) / H) * 100).toFixed(2)}%"></i>`).join("")}</div>
    <div class="n-ends"><span>${esc(DAY.exec(rows[0][0])[1])}</span><span>${esc(DAY.exec(rows[last][0])[1])}</span></div></div>`;
}

const headRow = (title) => `<div class="n-figh"><span>${title}</span><button type="button" class="n-sw" data-gd="astable" aria-pressed="false" data-track="guide_table">${icon("sort", { size: 18 })}<span>Table</span></button></div>`;

/** One table of the guide. i is its place in the guide's body. */
export function figure(b, i) {
  const { head, rows, note } = b, k = kindOf(b), cap = note ? `<figcaption>${esc(note)}</figcaption>` : "";
  const drawn = (html, title) => `<figure class="n-fig" data-b="${i}">${headRow(title)}<div data-pic>${html}</div><div data-tab hidden>${table({ head, rows, note: "" })}</div>${cap}</figure>`;
  if (k.kind === "line") return drawn(lineFig(b, k), "Drag to read a day");
  if (k.kind === "bars") {
    const best = k.cols.find((c) => c.u === "%") || k.cols[0], many = k.cols.length > 1;
    return drawn(`${many ? `<div class="gd-chips" role="group" aria-label="Which numbers">${k.cols.map((c) => `<button type="button" class="u-chip${c === best ? " on" : ""}" data-gd="col" data-c="${c.c}" aria-pressed="${c === best}">${esc(head[c.c])}</button>`).join("")}</div>` : ""}
      <ol class="n-bars" data-col="${best.c}">${barRows(b, k, best)}</ol>${rows.length > 9 ? `<button type="button" class="n-lk" data-gd="allbars">Show all ${rows.length}${icon("unfold", { size: 18 })}</button>` : ""}`, many ? "Pick what the bars show" : esc(head[best.c]));
  }
  if (k.kind === "days") return `<figure class="n-fig"><ol class="n-days">${rows.map((r) => `<li><b class="u-num">${esc(r[0])}</b><span>${esc(r[1] || "")}</span>${r[2] ? `<small>${esc(r.slice(2).join(", "))}</small>` : ""}</li>`).join("")}</ol>${cap}</figure>`;
  if (k.kind === "pair") return `<figure class="n-fig n-pair"><div class="n-ph"><b>${esc(head[1])}</b><b>${esc(head[2])}</b></div>${rows.map((r) => `<div class="n-pr"><h4>${esc((/^\d+$/.test(r[0]) ? head[0] + " " : "") + r[0])}</h4><p>${esc(r[1])}</p><p>${esc(r[2])}</p></div>`).join("")}${cap}</figure>`;
  if (k.kind === "list") return `<figure class="n-fig n-list"><dl>${rows.map((r) => `<dt>${esc(r[0])}</dt><dd>${esc(r[1])}</dd>`).join("")}</dl>${cap}</figure>`;
  return table(b);
}

// ---- what a tap or a finger does ----
export function asTable(btn) {
  const f = btn.closest(".n-fig"), on = btn.getAttribute("aria-pressed") !== "true";
  btn.setAttribute("aria-pressed", on);
  btn.querySelector("span").textContent = on ? "Drawing" : "Table";
  f.querySelector("[data-pic]").hidden = on;
  f.querySelector("[data-tab]").hidden = !on;
}
export function pickCol(btn, body) {
  const f = btn.closest("[data-b]"), b = body[f.dataset.b], k = kindOf(b), ol = f.querySelector(".n-bars"), c = k.cols.find((x) => String(x.c) === btn.dataset.c);
  for (const x of btn.parentNode.children) { x.classList.toggle("on", x === btn); x.setAttribute("aria-pressed", x === btn); }
  const v = c.got.map((x) => (x ? x.v : 0)), max = Math.max(...v.map(Math.abs)) || 1, neg = v.some((x) => x < 0);
  // A row can be a plain line for one number and a bar for another: then the list is made anew.
  const same = [...ol.children].every((li, i) => li.classList.contains("n-split") === !c.got[i]);
  if (!same) { ol.innerHTML = barRows(b, k, c, ol.children.length === b.rows.length); dress(ol); }
  else [...ol.children].forEach((li, i) => {
    if (li.classList.contains("n-split")) return;
    li.querySelector(".n-bv").textContent = b.rows[i][c.c];
    const w = li.querySelector(".n-bar"), x = w.firstElementChild;
    w.classList.toggle("n-both", neg);
    x.className = v[i] < 0 ? "n-neg" : "";
    x.style.width = Math.max(0.8, (Math.abs(v[i]) / max) * (neg ? 50 : 100)).toFixed(1) + "%";
  });
  ol.dataset.col = c.c;
}
export function allBars(btn, body) {
  const f = btn.closest("[data-b]"), b = body[f.dataset.b], k = kindOf(b), ol = f.querySelector(".n-bars");
  ol.innerHTML = barRows(b, k, k.cols.find((c) => String(c.c) === ol.dataset.col), true);
  dress(ol);
  btn.remove();
}
/** A finger or the mouse on a line reads the nearest day. */
export function readDay(e, body) {
  const plot = e.target.closest?.(".n-plot");
  if (!plot || (e.type === "pointermove" && !e.buttons && e.pointerType !== "mouse")) return;
  const f = plot.closest("[data-b]"), b = body[f.dataset.b], k = kindOf(b), r = plot.getBoundingClientRect(), s = span(k);
  const a = k.t[0], z = k.t[k.t.length - 1], t = a + ((e.clientX - r.left) / r.width) * (z - a);
  let i = 0;
  k.t.forEach((x, j) => { if (Math.abs(x - t) < Math.abs(k.t[i] - t)) i = j; });
  const x = (((k.t[i] - a) / (z - a)) * 100).toFixed(2) + "%";
  f.querySelector("[data-when]").textContent = whenOf(b, i);
  f.querySelector(".n-cur").style.left = x;
  k.cols.forEach((c, j) => {
    f.querySelector(`[data-v="${c.c}"]`).textContent = b.rows[i][c.c];
    const d = f.querySelector(`.n-dot[data-c="${j}"]`);
    d.style.left = x;
    d.style.top = ((yOf(c.got[i].v, s) / H) * 100).toFixed(2) + "%";
  });
}
