// Home page "Remembering Warren Buffett" banner. The markup sits in
// partials/landing.html with `hidden`; an inline script there shows it before
// first paint on a full load, and this module does the same after an in-app
// render (innerHTML does not run that script) and wires the dismiss button.
// It stops showing after 2026-12-09 23:59 IST.

const KEY = "ss.memorial.buffett";
const END = Date.parse("2026-12-09T23:59:59+05:30");

function shouldShow() {
  if (Date.now() > END) return false;
  try { return !localStorage.getItem(KEY); } catch { return true; }
}

export function mountMemorialBanner(root) {
  const b = root.querySelector("[data-memorial-banner]");
  if (!b) return;
  if (!shouldShow()) { b.remove(); return; }
  b.hidden = false;
  b.querySelector("[data-memorial-close]")?.addEventListener("click", () => {
    try { localStorage.setItem(KEY, "1"); } catch { /* private mode: hide for this view only */ }
    b.remove();
  }, { once: true });
}
