// =============================================================================
// Report card, new look: the card, a meter to the next letter, and three tabs
// (Parts, Weeks, Road). Only where things stand and how they look: every mark
// and letter comes from the view model of js/pages/reportCardV4.js, and the
// card itself is the same drawing. Drawn after the app's page (handover/report.md).
// =============================================================================

import { icon } from "../../components/icons.js";
import { pinSvg } from "../../achievements/pins.js";
import { cardSvg, sealSvg, PART_PIN } from "../../coach/reportCardArt.js";
import { pillarName, pillarCopy, factText, unlockText, overallSummary } from "../../coach/reportCardCopy.js";
import * as W from "../../coach/reportCardWeek.js";

const faint = (html) => `<span class="r2-faint">${html}</span>`;
const pct = (n) => `${Math.max(0, Math.min(100, Math.round(n * 100) / 100))}%`;

/** A bar from 0 to 100; the gaps are where the next plating starts. */
function bar(score, tone, cuts = []) {
  return `<svg class="r2-bar m-${tone}" width="100%" height="6" aria-hidden="true"><rect class="t" width="100%" height="6" rx="3"/><rect class="f" width="${pct(score)}" height="6" rx="3"/>${cuts.filter((c) => c < 100).map((c) => `<rect class="g" x="${pct(c)}" width="2" height="6"/>`).join("")}</svg>`;
}

export function page2(vm, rc, k, o) {
  const { T, esc } = k;
  const hi = k.hinglish();
  if (!vm) return `<div class="r2">${bar1("", k)}<div class="r2-hero"><i class="skeleton r2-skel"></i></div></div>`;
  const card = cardSvg(k.cardOf(vm, 272));
  const tab = (key, word) => `<button type="button" role="tab" id="r2-t-${key}" aria-selected="${o.tab === key}" aria-controls="r2-panel" data-rc="tab:${key}">${word}</button>`;
  const body = !vm.graded
    ? `<section class="r2-sec"><h2>${rc.pillars.market?.state === "hidden" || !rc.pillars.market ? T("Five parts", "Paanch hisse") : T("Six parts", "Chhe hisse")}</h2>${partRows(vm, rc, k, hi)}</section>`
    : `<div class="r2-tabbed"><div class="r2-tabs" role="tablist" aria-label="${T("Report card", "Report card")}">${tab("parts", T("Parts", "Hisse"))}${tab("weeks", T("Weeks", "Hafte"))}${tab("road", T("Road", "Raasta"))}</div>
        <div id="r2-panel" role="tabpanel" aria-labelledby="r2-t-${o.tab}">${o.tab === "weeks" ? weeks(vm, k, o) : o.tab === "road" ? road(vm, k, hi) : parts(vm, rc, k, hi)}</div></div>`;
  return `<div class="r2">
    ${bar1(vm.graded ? T(`Week of ${k.day(vm.wk, true)}`, `${k.day(vm.wk, true)} ka hafta`) : "", k)}
    <div class="r2-hero">
      ${vm.graded
        ? `<button type="button" class="r2-card" data-rc="story" aria-label="${esc(T(`Your card: ${vm.score} marks, grade ${vm.grade}. Play this week's story`, `Tumhara card: ${vm.score} marks, grade ${vm.grade}. Is hafte ki story chalao`))}">${card}</button>${meter(vm, k)}
        <div class="r2-two"><button type="button" class="u-pb plain" data-rc="story" data-track="r2_story">${T("Play this week's story", "Is hafte ki story")}</button><button type="button" class="u-pb line" data-rc="send" data-track="r2_send">${T("Send my card", "Card bhejo")}</button></div>`
        : `<div class="r2-card">${card}</div><p class="r2-lead">${T("A grade for how you decide, not for how the market moved.", "Grade tumhare faislon ka hai, market ke chalne ka nahi.")}</p><p class="r2-quiet mid">${esc(overallSummary(rc.overall, hi))}</p>`}
    </div>
    ${o.noTrades ? `<div class="r2-start"><p class="r2-quiet">${T("Place a few trades, finish a crash replay, ask Saathi a question. Each one opens a part of your card.", "Kuch trades lagao, ek crash replay poora karo, Saathi se sawaal pucho. Har cheez card ka ek hissa kholti hai.")}</p><a class="u-pb plain" href="/stocks" data-track="r2_markets">${T("Browse markets", "Markets dekho")}</a></div>` : ""}
    ${body}
    ${o.remarks}${o.achievements}
  </div>`;
}

const bar1 = (sub, k) => `<header class="t2-bar r2-top"><a class="u-tap" href="/portfolio" data-rc="back" aria-label="${k.T("Back", "Peeche")}">${icon("back")}</a>
    <div><h1>Report card</h1>${sub ? `<p>${k.esc(sub)}</p>` : ""}</div>
    <button type="button" class="u-tap" data-rc="how" aria-label="${k.T("How it's scored", "Score kaise banta hai")}">${icon("info")}</button></header>`;

function meter(vm, k) {
  const { T, marks } = k;
  const min = vm.road.find((r) => r.state === "here")?.at ?? 0;
  const to = vm.next ? vm.next.at : 100;
  const part = Math.max(3, ((vm.score - min) / Math.max(1, to - min)) * 100);
  const say = !vm.next ? T("The top letter", "Sabse upar ka letter")
    : T(`${marks(vm.next.left)} to ${/^A/.test(vm.next.grade) ? "an" : "a"} ${vm.next.grade}`, `${vm.next.grade} tak ${marks(vm.next.left)}`);
  return `<button type="button" class="r2-meter" data-rc="road" aria-label="${k.esc(`${vm.score} marks. ${say}. ${T("Open the road", "Raasta kholo")}`)}">
      <span class="row"><b>${vm.grade}</b>${bar(part, "gold")}<b class="to">${vm.next ? vm.next.grade : "100"}</b></span><span class="say">${say}</span></button>`;
}

// ---- Parts --------------------------------------------------------------------
function parts(vm, rc, k, hi) {
  const { T, esc, NAME, day } = k;
  const list = (up) => vm.changes.filter((c) => (c.by > 0) === up).map((c) => NAME[c.key]);
  const and = (a) => a.length < 2 ? a.join("") : `${a.slice(0, -1).join(", ")} ${T("and", "aur")} ${a[a.length - 1]}`;
  let say;
  if (!vm.weeksKnown) say = T("Earlier weeks are not loaded yet.", "Pichhle hafte abhi load nahi hue.");
  else if (!vm.prev) say = T("This is your first saved card. From next week this shows which parts moved.", "Yeh tumhara pehla saved card hai. Agle hafte se yahan dikhega kaunsa hissa hila.");
  else if (!vm.changes.length) say = T(`All parts are within 2 marks of your card of ${day(vm.prev.week)}.`, `Saare hisse ${day(vm.prev.week)} ke card se 2 marks ke andar hain.`);
  else {
    const bits = [list(true).length ? `${and(list(true))} ${T("up", "upar")}` : "", list(false).length ? `${and(list(false))} ${T("down", "neeche")}` : ""].filter(Boolean).join(", ");
    say = T(`${bits} since ${day(vm.prev.week)}. Under 3 marks counts as the same.`, `${day(vm.prev.week)} se ${bits}. 3 marks se kam ka fark nahi ginte.`);
  }
  let next = "";
  if (vm.nextPlate) {
    const { key, n } = vm.nextPlate;
    next = `<p class="r2-next">${faint(pinSvg(PART_PIN[key], n.plating, { size: 40 }))}<span><b>${esc(T(`Next plating: ${NAME[key]} to ${n.plating}.`, `Agli plating: ${NAME[key]} ${n.plating} par.`))}</b> ${esc(T(`${k.marks(n.left)} to go.`, `${k.marks(n.left)} aur.`))} ${esc(pillarCopy(key, hi)?.tryThis || "")}</span></p>`;
  }
  return `<div class="r2-say"><h2>${T("What changed this week", "Is hafte kya badla")}</h2><p class="r2-quiet">${esc(say)}</p></div>${partRows(vm, rc, k, hi)}${next}`;
}

/** The change of a part since the last saved card: an arrow and a number, or "same". */
function moved(vm, k, key, now) {
  const was = vm.prev?.parts?.[key];
  if (!Number.isFinite(was) || !Number.isFinite(now)) return "";
  const by = now - was;
  if (Math.abs(by) < W.MOVE_MARKS) return `<span class="r2-by">${k.T("same", "utna hi")}</span>`;
  return `<span class="r2-by ${by > 0 ? "up" : "down"}">${icon(by > 0 ? "rise" : "drop", { size: 14 })}${Math.abs(by)}</span>`;
}

function partRows(vm, rc, k, hi) {
  const { T, esc, NAME, PLATE } = k;
  return `<ul class="r2-parts">${W.PART_KEYS.map((key) => {
    const p = rc.pillars[key];
    if (!p || p.state === "hidden") return "";
    if (p.state === "scored") {
      const t = vm.plat[key], n = W.nextPlating(key, p.score, p.detail);
      const sub = !n ? PLATE[t] : n.needsTrades ? T(`${PLATE[t]}, more trades to ${n.plating}`, `${PLATE[t]}, ${n.plating} ke liye aur trades`) : T(`${PLATE[t]}, ${k.marks(n.left)} to ${n.plating}`, `${PLATE[t]}, ${n.plating} tak ${k.marks(n.left)}`);
      const was = vm.prev?.parts?.[key], by = Number.isFinite(was) ? p.score - was : 0;
      return `<li><button type="button" class="r2-part" data-rc="pillar:${key}" aria-label="${esc(`${pillarName(key, hi)}: ${p.score} ${T("of 100", "/100")}, ${PLATE[t]}${Math.abs(by) >= W.MOVE_MARKS ? `, ${by > 0 ? T("up", "upar") : T("down", "neeche")} ${Math.abs(by)}` : ""}`)}">
        ${pinSvg(PART_PIN[key], t, { size: 44 })}<span class="mid"><b>${esc(NAME[key])}</b><span class="t-${t}">${esc(sub)}</span>${bar(p.score, t, W.PLATING_CUTS[key])}</span><span class="end"><b class="u-num">${p.score}</b>${moved(vm, k, key, p.score)}</span></button></li>`;
    }
    const pale = faint(pinSvg(PART_PIN[key], "bronze", { size: 44 }));
    if (p.state === "pending") return `<li><div class="r2-part">${pale}<span class="mid"><b>${esc(NAME[key])}</b><span>${T("Loading", "Load ho raha")}</span></span></div></li>`;
    return `<li><button type="button" class="r2-part" data-rc="pillar:${key}">${pale}<span class="mid"><b>${esc(NAME[key])}</b><span>${esc(unlockText(key, p.unlock, hi))}</span></span></button></li>`;
  }).join("")}</ul>`;
}

// ---- Weeks --------------------------------------------------------------------
function weeks(vm, k, o) {
  const { T, esc, day } = k;
  const all = W.allWeeks(vm.saved, vm, vm.wk);
  let chart;
  if (!vm.weeksKnown) chart = `<p class="r2-quiet">${T("Earlier weeks are not loaded yet.", "Pichhle hafte abhi load nahi hue.")}</p>`;
  else if (all.length < 2) chart = `<p class="r2-quiet">${T("This is your first saved card. The line starts next week.", "Yeh tumhara pehla saved card hai. Line agle hafte se shuru hogi.")}</p>`;
  else {
    const goal = vm.next?.at ?? null;
    const lo = Math.min(...all.map((w) => w.score), goal ?? 100) - 4, hiY = Math.max(...all.map((w) => w.score), goal ?? 0) + 4;
    const x = (i) => 4 + (i / (all.length - 1)) * 92, y = (v) => 100 - ((v - lo) / Math.max(1, hiY - lo)) * 100;
    const lines = all.slice(1).map((w, i) => `<line x1="${pct(x(i))}" y1="${pct(y(all[i].score))}" x2="${pct(x(i + 1))}" y2="${pct(y(w.score))}"/>`).join("");
    const dots = all.map((w, i) => `<circle cx="${pct(x(i))}" cy="${pct(y(w.score))}" r="${i === all.length - 1 ? 4.5 : all.length > 26 ? 1.5 : 3}"/>`).join("");
    chart = `${goal ? `<p class="r2-quiet">${T(`The dashed line is ${vm.next.grade} at ${goal}.`, `Dashed line ${goal} par ${vm.next.grade} hai.`)}</p>` : ""}
      <p class="r2-read" data-read aria-live="off">&nbsp;</p>
      <svg class="r2-chart" data-chart width="100%" height="132" role="img" aria-label="${esc(T(`Your marks, week by week. From ${all[0].score} marks to ${vm.score} marks.`, `Tumhare marks, hafte dar hafte. ${all[0].score} se ${vm.score} marks.`))}" data-says="${esc(JSON.stringify(all.map((w) => `${w.score} marks, ${k.fullDay(w.week)}`)))}">${goal ? `<line class="goal" x1="0" x2="100%" y1="${pct(y(goal))}" y2="${pct(y(goal))}"/>` : ""}${lines}${dots}</svg>`;
  }
  // Whole marks beside each other: the exact difference, "same" only for none (MOVE_MARKS is for single parts).
  const rows = all.slice(-4).reverse().map((w) => {
    const before = all[all.indexOf(w) - 1];
    const by = before ? w.score - before.score : null, open = o.week === w.week;
    const delta = by == null ? "" : !by ? `<span class="r2-by">${T("same", "utna hi")}</span>` : `<span class="r2-by ${by > 0 ? "up" : "down"}">${icon(by > 0 ? "rise" : "drop", { size: 14 })}${Math.abs(by)}</span>`;
    const plating = W.cardPlating(w.grade);
    return `<li><button type="button" class="r2-week" data-rc="week:${w.week}" aria-expanded="${open}">${sealSvg(w.grade, 44, plating)}<span class="mid"><b>${w.now ? T("This week", "Yeh hafta") : esc(day(w.week, true))}</b><span>${esc([w.grade, plating === "plain" ? T("a plain card", "saada card") : T(`a ${plating === "platinum" ? "rainbow" : plating} card`, `${plating === "platinum" ? "rainbow" : plating} card`)].join(", "))}</span></span><span class="end"><b class="u-num">${w.score}</b>${delta}</span><i class="chev">${icon("next", { size: 20 })}</i></button>
      ${open ? `<dl class="r2-wparts">${W.PART_KEYS.filter((key) => Number.isFinite(w.parts?.[key])).map((key) => `<div><dt>${esc(k.NAME[key])}</dt><dd class="u-num">${w.parts[key]}</dd></div>`).join("")}</dl>` : ""}</li>`;
  }).join("");
  return `<div class="r2-say"><h2>${T("Your marks, week by week", "Tumhare marks, hafte dar hafte")}</h2>${chart}</div><ul class="r2-weeks">${rows}</ul>${all.length > 4 ? `<button type="button" class="u-more" data-rc="weeks">${T(`Show all ${all.length} weeks`, `Saare ${all.length} hafte dekho`)}</button>` : ""}`;
}

// ---- Road ---------------------------------------------------------------------
function road(vm, k, hi) {
  const { T, esc, day, marks, CARD_WORD } = k;
  return `<ol class="r2-road">${vm.road.map((r) => {
    const word = CARD_WORD[r.plating]?.[hi ? 1 : 0] || "";
    let t = T(`${r.grade} at ${r.at}`, `${r.at} par ${r.grade}`), sub = word;
    if (r.state === "here") {
      t = T("You are here", "Tum yahan ho");
      sub = vm.holding ? T(`${r.grade}, kept. Under ${r.at - W.HOLD_MARKS} it changes.`, `${r.grade} tika hai. ${r.at - W.HOLD_MARKS} se neeche badlega.`)
        : vm.since && vm.since < vm.wk ? T(`${r.grade} since ${day(vm.since, true)}, ${marks(vm.score)}.`, `${day(vm.since, true)} se ${r.grade}, ${marks(vm.score)}.`) : `${r.grade}, ${marks(vm.score)}.`;
    } else if (r.state === "next") { t = T(`Next: ${r.grade} at ${r.at}`, `Agla: ${r.at} par ${r.grade}`); sub = `${T(`${marks(r.left)} to go.`, `${marks(r.left)} aur.`)} ${word}`; }
    else if (r.state === "done") sub = r.since ? T(`Reached ${day(r.since, true)}.`, `${day(r.since, true)} ko pahunche.`) : "";
    const seal = sealSvg(r.grade, r.state === "here" ? 58 : 44, r.plating);
    return `<li class="${r.state}"><span class="node">${r.state === "done" ? icon("check", { size: 14 }) : ""}</span><span class="seal">${r.state === "far" || r.state === "next" ? faint(seal) : seal}</span><span class="mid"><b>${esc(t)}</b><small>${esc(sub)}</small></span></li>`;
  }).join("")}</ol>`;
}

// ---- One part, as a sheet ----------------------------------------------------------
export function partSheet(p, vm, input, k, partsTable) {
  const { T, esc, PLATE } = k;
  const hi = k.hinglish();
  const c = pillarCopy(p.key, hi);
  const scored = p.state === "scored";
  const t = scored ? vm.plat[p.key] : "bronze";
  const cuts = W.PLATING_CUTS[p.key] || [];
  const n = scored ? W.nextPlating(p.key, p.score, p.detail) : null;
  const extra = p.key === "discipline" && scored && !(Number(p.detail?.trades) >= W.DISCIPLINE_PLATINUM_TRADES)
    ? T(` Platinum also needs ${W.DISCIPLINE_PLATINUM_TRADES} or more trades.`, ` Platinum ke liye ${W.DISCIPLINE_PLATINUM_TRADES} trades bhi chahiye.`) : "";
  const facts = scored ? p.facts.map((f) => `<li class="tone-${f.tone}">${esc(factText(f, hi))}</li>`).join("")
    : `<li class="tone-info">${esc(p.state === "locked" ? unlockText(p.key, p.unlock, hi) : T("Could not load this right now.", "Yeh abhi load nahi hua."))}</li>`;
  const st = input.stats;
  const context = p.key === "discipline" && st?.roundTrips?.length ? `<p class="r2-quiet">${esc(T(
    `Closed positions so far: ${st.wins} won, ${st.losses} lost, ${st.evens} even. For context only: wins and losses are luck as much as skill, so they are not part of this score.`,
    `Ab tak band hui positions: ${st.wins} jeeti, ${st.losses} haari, ${st.evens} barabar. Sirf context ke liye: jeet haar me luck bhi hota hai, isliye yeh score me nahi ginti.`))}</p>` : "";
  return `<div class="r2-ph">${scored ? pinSvg(PART_PIN[p.key], t, { size: 72 }) : faint(pinSvg(PART_PIN[p.key], t, { size: 72 }))}
      <div><span>${scored ? T(`${p.share}% of your grade today`, `Aaj tumhare grade ka ${p.share}%`) : T(`${p.weight}% of the grade once unlocked`, `Unlock hone par grade ka ${p.weight}%`)}</span>
      ${scored ? `<p><b class="u-num">${p.score}</b> /100 <i class="t-${t}">${PLATE[t]}</i></p>` : ""}</div></div>
    ${scored ? `${bar(p.score, t, cuts)}<p class="r2-cuts"><b class="t-silver">Silver ${cuts[0]}</b><b class="t-gold">Gold ${cuts[1]}</b><b class="t-platinum">Platinum ${cuts[2]}</b></p>
      ${n && !n.needsTrades ? `<p class="r2-quiet">${esc(T(`${k.marks(n.left)} to ${n.plating}.`, `${n.plating} tak ${k.marks(n.left)}.`))}${esc(extra)}</p>` : extra ? `<p class="r2-quiet">${esc(extra.trim())}</p>` : ""}` : ""}
    <ul class="r2-facts">${facts}</ul>${scored ? partsTable : ""}${context}
    <h3>${T("What counts", "Kya ginta hai")}</h3><p class="r2-quiet">${esc(c.what)}</p>
    <h3>${T("How it is scored", "Score kaise banta hai")}</h3><p class="r2-quiet">${esc(c.how)}</p>
    <div class="r2-try"><b>${T("Something to try", "Ek cheez try karo")}</b><p>${esc(c.tryThis)}</p></div>
    <div class="n2-foot r2-foot">${scored ? `<button type="button" class="u-pb ask" data-ask>${icon("saathi", { size: 20 })}${T("Ask Saathi", "Saathi se pucho")}</button>` : ""}<button type="button" class="u-pb line" data-ok>${T("Got it", "Samajh gaya")}</button></div>`;
}
