// "Value over time" on its own page (new look): a large chart, what the total
// was under the finger, and the highest and lowest point of the range. Opened
// with the button beside the chart on Home. The phone's Back button closes it.
//
//   const s = openValueSheet({ get, pick, onClose })
//     get()      the numbers of now: { line, big, ranges, boxes }
//     pick(key)  another range was tapped; the page redraws and calls s.update()
//   s.update()   the prices or the range changed
import { openSheet } from "../../components/pickSheet.js";
import { mountValueChart } from "../../components/valueChart.js";
import { rangeFacts } from "../../data/valueLine.js";
import { formatPrice } from "../../money.js";
import { escapeHtml, escapeAttr } from "../stock/html.js";
import { rangeButtons, readLine } from "./view2.js";

export function openValueSheet({ get, pick, onClose }) {
  let chart = null, range = "", lift = null;
  const m0 = get();
  const sheet = openSheet({
    title: "Value over time", className: "p2v",
    html: `
      <p class="p2v-when" data-when>Your total now</p>
      <p class="p2v-big u-num" data-big>${formatPrice(m0.big)}</p>
      <p class="p2-read u-num" data-read></p>
      <div class="p2v-chart" data-chart></div>
      <div class="p2v-zoom"><span data-hint>Pinch to zoom, double tap to see it all.</span><button type="button" class="p2-tool" data-unzoom hidden>Reset zoom</button></div>
      <div class="p2-ranges" data-ranges></div>
      <h3>In this range</h3>
      <div class="p2v-facts u-num" data-facts></div>
      <h3>Where the gain or loss is</h3>
      <div class="p2v-facts u-num" data-boxes></div>
      <h3>How the line is made</h3>
      <p class="p2v-how">Your total is saved after every trade and once each trading day at 16:00. The last point is your total now.</p>`,
  });
  const q = (s) => sheet.card.querySelector(s);
  const patch = (el, html) => { if (el.innerHTML !== html) el.innerHTML = html; };
  const row = (label, value, cls = "") => `<p><span>${escapeHtml(label)}</span><b${cls ? ` class="${escapeAttr(cls)}"` : ""}>${escapeHtml(value)}</b></p>`;

  function draw(first) {
    const m = get(), l = m.line, f = rangeFacts(l.pts), still = !first && range === l.key;
    range = l.key;
    const onScrub = (p) => {
      lift = p;
      q("[data-big]").textContent = formatPrice(p ? Math.round(p.v) : get().big);
      q("[data-when]").textContent = p ? `Your total on ${l.stamp(p.t)}` : "Your total now";
      patch(q("[data-read]"), readLine(l, p));
    };
    const data = { pts: l.pts, span: l.span, start: l.start, stamp: l.stamp, format: (v) => formatPrice(Math.round(v)), onScrub, still };
    patch(q("[data-ranges]"), rangeButtons(m.ranges));
    patch(q("[data-facts]"), row(`At the start, ${l.stamp(f.first.t)}`, formatPrice(f.first.v)) + row(`Highest, ${l.stamp(f.hi.t)}`, formatPrice(f.hi.v))
      + row(`Lowest, ${l.stamp(f.lo.t)}`, formatPrice(f.lo.v)) + row("Now", formatPrice(f.last.v), "now"));
    patch(q("[data-boxes]"), m.boxes.map((b) => row(b.label, b.value, b.tone)).join(""));
    if (chart) chart.set(data);
    else chart = mountValueChart(q("[data-chart]"), { ...data, tip: false, zoom: true, onZoom(times) {
      q("[data-hint]").hidden = times > 1.001; q("[data-unzoom]").hidden = !(times > 1.001);
      q("[data-unzoom]").textContent = `Reset zoom (${times.toFixed(1)}×)`;
    } });
    if (!lift) onScrub(null);
  }
  draw(true);
  sheet.card.addEventListener("click", (e) => {
    const r = e.target.closest("[data-pf-range]");
    if (r) pick(r.dataset.pfRange);
    else if (e.target.closest("[data-unzoom]")) chart.unzoom();
  });

  // Back closes it: one entry in the history while it is open (as coachPanel.js does).
  history.pushState({ ...(history.state || {}), ssValue: 1 }, "", location.href);
  const onPop = () => { if (!history.state?.ssValue) sheet.close("back"); };
  const onNav = () => sheet.close("nav");
  window.addEventListener("popstate", onPop);
  window.addEventListener("ss:navigate", onNav, { once: true });
  sheet.closed.then((how) => {
    window.removeEventListener("popstate", onPop);
    window.removeEventListener("ss:navigate", onNav);
    chart?.destroy(); chart = null;
    if (how == null && history.state?.ssValue) history.back();
    onClose?.();
  });
  return { update() { if (chart) draw(false); }, close: () => sheet.close(null) };
}
