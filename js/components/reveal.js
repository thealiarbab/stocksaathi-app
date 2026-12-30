// =============================================================================
// WRITES AN ANSWER OUT AT A READING PACE, whatever pace it arrived at.
//
// Measured on 30 Dec 2026: the model's whole answer, 37 pieces, reached the
// browser within 0.15 seconds after the thinking ended. The page painted every
// piece at once, and so a long answer simply appeared. Here the text is let out
// by the clock: fast while much is waiting, slower near the end, always at whole
// words, about two seconds for a long answer. It never holds back an answer that
// arrives slower than that.
// =============================================================================

const MIN_CPS = 150;      // characters a second when little is waiting
const PULL = 1.5;         // and this share of the waiting text a second on top
// The first word waits for the end of the text, this long at most: the figures of a
// whole answer are checked when it ends (agent.js), and a draft that fails must not
// have been on the screen. The model needs 0.2 to 1.5 seconds for all of it.
const HOLD_MS = 1300;

/** Pure: how many characters may stand after dt ms. Never inside a word, unless the text ends there. */
export function step(text, shown, dtMs) {
  const left = text.length - shown;
  if (left <= 0) return text.length;
  return Math.min(text.length, shown + Math.max(MIN_CPS, left * PULL) * (Math.min(dtMs, 1200) / 1000));
}
export function atWord(text, n) {
  if (n >= text.length) return text.length;
  const at = Math.floor(n);
  const cut = Math.max(text.lastIndexOf(" ", at), text.lastIndexOf("\n", at));
  return cut < 0 ? 0 : cut;
}

/**
 * Half-written markdown, made fit to draw: an open **bold** is closed, a lone
 * list or heading mark waits for its first word, and a table shows whole rows only.
 */
export function tidyPartial(text) {
  const lines = String(text || "").split("\n");
  let last = lines.length - 1;
  if (/^\s*\|/.test(lines[last])) { lines.pop(); last--; }                                 // a row still being written
  if (last >= 0 && /^\s*\|/.test(lines[last]) && !/^\s*\|/.test(lines[last - 1] || "")) { lines.pop(); last--; }   // a head without its rule
  if (last >= 0) {
    if (/^\s*(?:[-*•]|\d{1,3}[.)]|#{1,4})?\s*\**\s*$/.test(lines[last])) lines[last] = "";
    else if ((lines[last].match(/\*\*/g) || []).length % 2) lines[last] = lines[last].replace(/\s+$/, "") + "**";
  }
  return lines.join("\n");
}

const still = () => {
  try { return document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return true; }
};

/** draw(text, whole) is called at most once a frame. */
export function createReveal(draw) {
  let text = "", shown = 0, drawn = -1, at = 0, raf = 0, waiting = [], ended = false, came = 0;
  const finish = () => { const w = waiting; waiting = []; w.forEach((f) => f()); };
  const put = (n) => { if (n !== drawn) { drawn = n; draw(text.slice(0, n), n >= text.length); } };
  const flush = () => { cancelAnimationFrame(raf); raf = 0; shown = text.length; put(shown); finish(); };
  const frame = (now) => {
    raf = 0;
    if (!shown && !ended) {
      came = came || now;
      if (now - came < HOLD_MS) { raf = requestAnimationFrame(frame); return; }
    }
    if (still()) { flush(); return; }
    shown = step(text, shown, at ? now - at : 16);
    at = now;
    put(atWord(text, shown));
    if (shown < text.length) raf = requestAnimationFrame(frame); else { at = 0; finish(); }
  };
  return {
    set(next) {
      next = String(next || "");
      // A text that was replaced (not continued) starts over from what both share.
      if (!next.startsWith(text.slice(0, Math.floor(shown)))) { shown = 0; drawn = -1; }
      text = next;
      if (!text) { cancelAnimationFrame(raf); raf = 0; at = 0; shown = 0; drawn = -1; came = 0; finish(); return; }
      if (!raf) raf = requestAnimationFrame(frame);
    },
    /** Resolves when all of it stands on the page; at once in a hidden tab, and never later than 6 s. */
    done() {
      ended = true;
      if (still() || shown >= text.length) { flush(); return Promise.resolve(); }
      return new Promise((r) => {
        const t = setTimeout(flush, 6000);
        const seen = () => { if (document.hidden) flush(); };
        document.addEventListener("visibilitychange", seen);
        waiting.push(() => { clearTimeout(t); document.removeEventListener("visibilitychange", seen); r(); });
        if (!raf) raf = requestAnimationFrame(frame);
      });
    },
    flush,
  };
}
