// The page a student wanted when the login page came up. After login (or a new
// account) that page opens, not the portfolio. Kept for this tab only, for half
// an hour, and cleared at logout (js/auth/deviceData.js).
const KEY = "ss.wantedPage";
const KEEP_MS = 30 * 60 * 1000;
// Pages someone who is logged in can open from a link: the app's own, never
// an address from outside and never the login pages themselves.
const OK = /^\/(portfolio|report-card|settings|stocks|crash-replay|chat|achievements|news|leaderboard)(\/[A-Za-z0-9&._%-]*)*\/?(\?[^#]*)?$/;

export function rememberWanted(path = location.pathname + location.search) {
  if (!OK.test(path)) return;
  try { sessionStorage.setItem(KEY, JSON.stringify({ path, at: Date.now() })); } catch {}
}

/** The remembered page, once; otherwise the portfolio. */
export function takeWanted() {
  try {
    const w = JSON.parse(sessionStorage.getItem(KEY) || "null");
    sessionStorage.removeItem(KEY);
    if (w && Date.now() - w.at < KEEP_MS && OK.test(w.path)) return w.path;
  } catch {}
  return "/portfolio";
}
