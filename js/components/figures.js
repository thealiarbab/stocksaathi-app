// Small helpers for figures in the new look: a price whose digits can roll one
// by one, and the 24-hour clock ("Opens Mon 09:15").
import { escapeHtml } from "../pages/stock/html.js";

/** The inside of a figure: one span for each sign. Give the box an aria-label with the whole figure. */
export const digits = (text) => [...String(text)].map((d) => `<span aria-hidden="true">${escapeHtml(d)}</span>`).join("");

/** Only the digits that changed roll in: from below when the figure grew. `was` is the text before the redraw. */
export function rollDigits(el, was) {
  const now = el?.textContent;
  if (!was || !now || now === was || now.length !== was.length || document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const from = Number(now.replace(/[^\d.]/g, "")) > Number(was.replace(/[^\d.]/g, "")) ? "0.4em" : "-0.4em";
  [...el.children].forEach((d, i) => {
    if (now[i] !== was[i]) d.animate([{ transform: `translateY(${from})`, opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 260, easing: "cubic-bezier(0.22, 1, 0.36, 1)" });
  });
}

/** "Mon 9:15 AM" as "Mon 09:15". */
export const clock24 = (s) => String(s || "").replace(/(\d{1,2}):(\d\d) (AM|PM)/gi, (_, h, m, x) => `${String((h % 12) + (/pm/i.test(x) ? 12 : 0)).padStart(2, "0")}:${m}`);
