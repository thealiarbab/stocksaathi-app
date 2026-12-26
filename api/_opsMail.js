// The HTML of the owner's ops mail (daily brief and alerts), made from the
// watcher's plain text, in the new look of the site (css/ui.css): a drawn
// poster that changes with the day (/images/ops-*.png), white boxes, rows with
// a pin, buttons on a wall. A state is only mentioned when it is not fine.
// Lines this file does not know still show, in "Everything else", so a new
// line in the brief is never lost. With pictures blocked the poster is a
// plain coloured box with the same words.

const FONT = "Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif";
const SITE = "https://stocksaathi.co.in";
const INK = "#141414", SOFT = "#5C6473", LINE = "#E6E8EE", PAGE = "#F8F9FB", GREEN = "#007A5C", RED = "#C93B3B", NAVY = "#1C2340";
// Face and wall of a source's pin.
const PINS = { Google: ["G", "#0E8FCB", "#0A6893"], ChatGPT: ["GPT", "#1FD1A1", "#0F5A46"], "direct visits": ["D", "#F39C12", "#B5720A"], "other search engines": ["S", "#C94F85", "#963960"], "social media": ["SM", "#C9A8FF", "#8B74B3"] };
const POSTER = { good: ["#8FD8FF", "#2C6FA8", "A kite over a rising green hill"], you: ["#FF7EB6", "#963960", "A market stall with a sign that says Your call"], bad: ["#FF8A2A", "#8A6110", "A line that falls and turns up again"] };

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const cap = (x) => x.replace(/^./, (c) => c.toUpperCase());
const num = (x) => Number(String(x).replace(/,/g, ""));
const n0 = (x) => x.toLocaleString("en-IN");
const plain = (s) => s.replace(/ \[ok\]/g, "").replace(/ \[bad\]/g, " (far below usual)").replace(/ \[unknown\]/g, " (too little data to judge)");
const linked = (s) => esc(s).replace(/https:\/\/[^\s<]+/g, (u) => `<a href="${u}" style="color:${GREEN};word-break:break-all;">${u}</a>`);

const text = (html, o = {}) => `<div style="font-size:${o.size || 16}px;line-height:1.5;color:${o.color || INK};margin:${o.margin || "0"};">${html}</div>`;
const section = (title, inner, count) => `<div style="padding:22px 0 0;"><div style="font-size:17px;font-weight:600;color:${INK};margin:0 0 4px;">${esc(title)}${count ? ` <span style="color:${SOFT};font-weight:500;">${count}</span>` : ""}</div>${inner}</div>`;
const table = (inner) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${inner}</table>`;
const button = (href, label) => `<a href="${esc(href)}" style="display:block;text-align:center;background:#00B386;border-bottom:3px solid #007A5C;color:#0A0B0F;font-size:15px;font-weight:700;line-height:20px;text-decoration:none;border-radius:10px;padding:13px 16px 12px;margin:12px 0 4px;">${label}</a>`;
const pin = ([letters, face, wall]) => `<div style="width:40px;height:37px;line-height:37px;text-align:center;background:${face};border-bottom:3px solid ${wall};border-radius:10px;font-size:12px;font-weight:700;color:#0A0B0F;">${letters}</div>`;
// White boxes, two or three to a line, as on Home.
const boxes = (list, per = 2) => { let h = ""; for (let i = 0; i < list.length; i += per) h += `<tr>${list.slice(i, i + per).map(([label, value, note, color], k) => `<td width="${Math.floor(100 / per)}%" valign="top" style="padding:4px ${k === per - 1 ? 0 : 4}px 4px ${k ? 4 : 0}px;"><div style="background:#ffffff;border:1px solid ${LINE};border-radius:10px;padding:11px 13px;"><div style="font-size:12px;line-height:1.4;color:${SOFT};">${label}</div><div style="font-size:20px;font-weight:600;line-height:1.35;color:${INK};">${value}</div><div style="font-size:12px;line-height:1.4;color:${color || SOFT};">${note}</div></div></td>`).join("")}</tr>`; return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="table-layout:fixed;">${h}</table>`; };

// "Heading: 3" and its indented lines -> [{ id, tags, title, more, link }]
function issues(b) {
  const items = [];
  for (const l of b.split("\n").slice(1)) {
    if (/^ {2}\S/.test(l) || !items.length) {
      const m = /^(#\d+|\(no number yet\)) (?:\[([^\]]+)\] )?(.*)$/.exec(l.trim());
      items.push(m ? { id: m[1], tags: m[2] || "", title: m[3], more: [] } : { id: "", tags: "", title: l.trim(), more: [] });
    } else {
      const d = /^Decide: (https:\/\/\S+)$/.exec(l.trim());
      if (d) items.at(-1).link = d[1]; else items.at(-1).more.push(l.trim());
    }
  }
  return items;
}
const issueList = (items) => items.map((x, i) => `<div style="padding:12px 0;${i < items.length - 1 ? `border-bottom:1px solid ${LINE};` : ""}">${text(linked(x.title), { size: 15 })}`
  + text(linked([[x.id, x.tags].filter(Boolean).join(", "), ...x.more.map(cap)].filter(Boolean).join(". ")), { size: 13, color: SOFT })
  + (x.link ? button(x.link, "Decide") : "") + "</div>").join("");

function parse(blocks) {
  const d = { up: [], today: [], sources: [], back: [], you: [], lists: [], rest: [], failing: [], closed: false };
  for (const b of blocks) {
    const first = b.split("\n")[0];
    let m, x;
    if ((m = /^Last 24 hours[^:]*: (.+)\.$/.exec(b))) {
      d.up = m[1].split(", ").map((s) => { const i = s.indexOf(" "); return [s.slice(0, i), s.slice(i + 1)]; });
      for (const [k, v] of d.up) if (parseFloat(v) < 99) d.failing.push(`the ${k} was up only ${v} of the day`);
    } else if ((m = /^Today so far: (.+)\.$/.exec(first)) && (x = m[1].split(/, (?=sign-ups|trades|page activity)/).map((s) => /^(.+?) ([\d,]+|\?) \[(ok|bad|unknown)\](?: \(([\d,]+) (.+)\))?$/.exec(s))).every(Boolean)) {
      d.today = x.map(([, name, n, state, was, when]) => ({ name, n, state, was, when }));
      for (const t of d.today) if (t.state === "bad") d.failing.push(`${t.name} are far below usual`.replace("activity are", "activity is"));
    } else if ((m = /^Sign-up funnel by source, visitors of (\S+): (.+?)\.( All unknown.*)?$/.exec(b)) && (x = m[2].split(/; (?![^(]*\))/).map((s) => /^(.+?) \[(ok|bad|unknown)\] ([\d,]+) visitors(?: \((.+)\))?$/.exec(s))).every(Boolean)) {
      d.day = m[1]; d.sourcesNote = m[3] ? m[3].trim() : "";
      d.sources = x.map(([, name, state, n, why]) => ({ name, state, n: num(n), why }));
      for (const s of d.sources) if (s.state === "bad") d.failing.push(`visitors from ${s.name} sign up less than usual`);
    } else if ((m = /^New users who came back: (.+?)\. Judged once a week\.$/.exec(b)) && (x = m[1].split(/, (?=day )/).map((s) => /^day (\d+) ([\d.]+%)? ?\[(ok|bad|unknown)\](?: \((.+)\))?$/.exec(s))).every(Boolean)) {
      d.back = x.map(([, k, v, state, usual]) => ({ k, v, state, usual }));
      for (const r of d.back) if (r.state === "bad") d.failing.push(`fewer new users came back after ${r.k} day${r.k === "1" ? "" : "s"}`);
    } else if ((m = /^Calendar: (.+)$/.exec(b))) {
      d.closed = / Almost no trades is normal today\.$/.test(b);
      d.calendar = cap(m[1].replace(/ Almost no trades is normal today\.$/, ""));
    } else if ((m = /^Ask a question[^\n]*:\n\s*(https:\/\/\S+)$/.exec(b))) d.ask = m[1];
    else if (/^(Waiting for your OK|Needs you): \d/.test(b)) d.you.push(...issues(b.replace(/\n {2}\(Links work for 48 hours\.\)$/, "")));
    else if (/\n {2}/.test(b) && /^[^:\n]{3,40}: \d+$/.test(first)) d.lists.push([first.replace(/: \d+$/, ""), issues(b)]);
    else {
      if (/^Robot journey \[bad\]/.test(b)) d.failing.push("the test robot could not finish its run");
      d.rest.push(b);
    }
  }
  return d;
}

// The poster: which one, its headline and the line under it. Trouble first,
// then what waits for the owner, then sign-ups.
function poster(d) {
  if (d.failing.length) return { art: "bad", h1: `${cap(d.failing[0])}` };
  if (d.you.length) return { art: "you", h1: d.you.length === 1 ? "One thing needs you" : `${d.you.length} things need you` };
  const s = d.today.find((t) => t.name === "sign-ups");
  if (!s || s.n === "?") return { art: "good", h1: "Nothing is failing" };
  const a = num(s.n), b = num(s.was), when = /^yesterday/.test(s.when || "") ? "this time yesterday" : "this time last week";
  return { art: "good", h1: `${s.n} new sign-up${a === 1 ? "" : "s"} today`, line: Number.isFinite(b) ? (a === b ? `The same as ${when}` : `${n0(Math.abs(a - b))} ${a > b ? "more" : "fewer"} than ${when}`) : "" };
}
function subline(d, first) {
  const out = [first, ...d.failing.slice(1).map(cap)].filter(Boolean);
  return out.join(". ");
}

function change(t, closed) {
  if (t.name === "trades" && closed) return ["Market closed today"];
  if (!t.was) return [t.state === "unknown" ? "Too little data to judge" : ""];
  const a = num(t.n), b = num(t.was), when = /^yesterday/.test(t.when) ? "yesterday" : "last week";
  if (!Number.isFinite(a) || !b) return [esc(`${t.was} ${t.when}`)];
  const pct = Math.round((a / b - 1) * 1000) / 10;
  return [`${pct >= 0 ? "+" : "&minus;"}${Math.abs(pct)}% on ${when}`, pct >= 0 ? GREEN : RED];
}

function sourcesHtml(d) {
  // Sources too small to judge share one row, unless that is all of them.
  const known = d.sources.filter((s) => s.state !== "unknown"), small = d.sources.filter((s) => s.state === "unknown");
  const list = known.length && small.length > 1
    ? [...known, { name: "everyone else", n: small.reduce((a, s) => a + s.n, 0), note: cap(small.map((s) => `${s.name} ${n0(s.n)}`).join(", ")), other: true }] : d.sources;
  const top = Math.max(...list.map((s) => s.n), 1);
  const day = new Date(`${d.day}T00:00:00Z`);
  const when = Number.isNaN(+day) ? d.day : day.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  return section(`Visitors on ${when}`, table(list.map((s, i) => {
    const p = PINS[s.name] || [esc(s.name[0].toUpperCase()), "#C3C8D2", "#8F96A6"], line = i < list.length - 1 ? `border-bottom:1px solid ${LINE};` : "";
    return `<tr><td width="52" valign="top" style="padding:12px 0;">${pin(p)}</td><td valign="top" style="padding:12px 0;${line}">${table(`<tr><td style="font-size:15px;line-height:20px;color:${INK};">${esc(cap(s.name))}</td><td align="right" style="font-size:15px;line-height:20px;font-weight:600;color:${INK};">${n0(s.n)}</td></tr>`)}`
      + `<div style="background:#E6E8EE;border-radius:99px;margin:8px 0 0;"><div style="width:${Math.max(2, Math.round((s.n / top) * 100))}%;height:6px;background:${p[1]};border-radius:99px;font-size:1px;line-height:1px;">&nbsp;</div></div>`
      + (s.why ? text(esc(`Below usual: ${s.why}`), { size: 13, color: RED, margin: "6px 0 0" }) : s.note ? text(esc(s.note), { size: 13, color: SOFT, margin: "6px 0 0" }) : "") + "</td></tr>";
  }).join("")) + (d.sourcesNote ? text(esc(d.sourcesNote), { size: 13, color: SOFT }) : ""));
}

function briefHtml(d) {
  let h = "";
  if (d.you.length) h += section("Needs you", issueList(d.you), d.you.length);
  const tiles = d.today.filter((t) => d.failing.length || d.you.length || t.name !== "sign-ups").map((t) => { const [note, color] = change(t, d.closed); return [esc(cap(t.name)), esc(t.n), note || "&nbsp;", color]; });
  if (d.up.length) {
    const low = d.up.reduce((a, b) => (parseFloat(b[1]) < parseFloat(a[1]) || !Number.isFinite(parseFloat(a[1])) ? b : a)), same = d.up.every(([, v]) => v === low[1]);
    tiles.push(["Uptime", esc(low[1].replace(/\.0%$/, "%")), esc(same ? "Site, API, database" : `${cap(low[0])}, the lowest`), parseFloat(low[1]) < 99 ? RED : ""]);
  }
  if (tiles.length % 2) tiles.push(["Needs you", d.you.length ? String(d.you.length) : "Nothing", d.lists.some(([t]) => t === "With the agent") ? `${d.lists.find(([t]) => t === "With the agent")[1].length} with the agent` : "All clear"]);
  if (tiles.length) h += `<div style="padding:12px 0 0;">${boxes(tiles)}</div>`;
  if (d.sources.length) h += sourcesHtml(d);
  if (d.back.length) h += section("New users who came back", `<div style="padding:4px 0 0;">${boxes(d.back.map((r) => [`After ${esc(r.k)} day${r.k === "1" ? "" : "s"}`, esc(r.v || "?"), r.usual ? esc(cap(r.usual)) : r.state === "unknown" ? "Too early to judge" : "As usual", r.state === "bad" ? RED : ""]), 3)}</div>`);
  for (const [title, items] of d.lists) h += section(title, issueList(items), items.length);
  if (d.ask) h += button(d.ask, "Ask about the site");
  const rest = [d.calendar, ...d.rest].filter(Boolean);
  if (rest.length) h += section("Everything else", rest.map((b) => text(b.split("\n").map((l) => linked(cap(plain(l.trim())))).join("<br>"), { size: 13, color: SOFT, margin: "0 0 8px" })).join(""));
  return h;
}

export function opsMailHtml(title, body) {
  const blocks = String(body).split(/\n{2,}/).filter((b) => b.trim());
  const brief = blocks[0]?.startsWith("StockSaathi daily brief, ");
  const date = brief ? blocks.shift().slice("StockSaathi daily brief, ".length) : "";
  const d = brief ? parse(blocks) : null;
  const top = d ? poster(d) : { h1: title }, sub = d ? subline(d, top.line) : "";
  const [sky, wall, alt] = POSTER[top.art] || [];
  const inner = d ? briefHtml(d) : blocks.map((b) => text(b.split("\n").map(linked).join("<br>"), { size: 15, margin: "14px 0 0" })).join("");
  const words = `<div style="font-size:30px;font-weight:800;line-height:1.12;letter-spacing:-0.8px;color:${d ? NAVY : INK};">${esc(top.h1)}</div>${sub ? `<div style="font-size:15px;font-weight:500;line-height:1.45;color:${NAVY};margin:6px 0 0;">${esc(sub)}</div>` : ""}`;
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>${esc(title)}</title></head>`
    + `<body style="margin:0;padding:0;background:${PAGE};font-family:${FONT};">`
    + (d ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;font-size:1px;line-height:1px;">${esc([sub, d.you.length ? "" : "Nothing needs you"].filter(Boolean).join(". "))}</div>` : "")
    + `<div style="background:${PAGE};max-width:560px;margin:0 auto;padding:12px 16px 32px;">`
    + table(`<tr><td width="42"><img src="${SITE}/images/icon-192.png" width="32" height="32" alt="" style="display:block;border-radius:8px;"></td><td><div style="font-size:17px;font-weight:700;line-height:1.25;color:${INK};">${d ? "Daily brief" : "StockSaathi alert"}</div>${date ? `<div style="font-size:13px;line-height:1.35;color:${SOFT};">${esc(date)}</div>` : ""}</td></tr>`)
    + (top.art ? `<div style="background:${sky};border-bottom:6px solid ${wall};border-radius:24px;overflow:hidden;margin:12px 0 0;"><div style="padding:22px 20px 10px;">${words}</div><img src="${SITE}/images/ops-${top.art}.png" width="528" alt="${alt}" style="display:block;width:100%;height:auto;border-radius:0 0 18px 18px;"></div>` : `<div style="padding:18px 0 0;">${words}</div>`)
    + inner + `</div></body></html>`;
}
