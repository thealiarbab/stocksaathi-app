// The line about the student's own holdings under the mood of the market.
import { formatPct } from "../../money.js";
import { navDay } from "../../data/portfolioDay.js";
import { escapeHtml } from "../stock/html.js";

/**
 * rows: [{ label, value, ch, fund, moveOn }], ch the last move or null.
 * A fund has one price a day, for a day that is over. So it is named with the day
 * of its NAV, never as "today"; without a known move the biggest share is named.
 * today: the prices are of this very day. On a Sunday they are of the last session.
 */
export function codaText(rows, ui2, today = true) {
  const known = rows.filter((r) => r.value > 0 && Number.isFinite(r.ch) && !(r.fund && !r.moveOn)).sort((a, b) => b.value - a.value);
  const biggest = rows.reduce((a, b) => (b.value > (a?.value || 0) ? b : a), null);
  const top = known.includes(biggest) ? biggest : known.find((r) => !r.fund);
  if (!top) return "";
  const name = `<strong>${escapeHtml(top.label)}</strong>`, pct = escapeHtml(formatPct(top.ch, { sign: true }));
  const what = top === biggest ? (ui2 ? "biggest holding" : "top holding") : ui2 ? "biggest share" : "top share";
  const shares = known.filter((r) => !r.fund), funds = rows.some((r) => r.fund);
  const move = top.fund ? `${pct} with its NAV of ${navDay(top.moveOn)}` : today ? `${pct} today` : `${pct} in the last session`;
  if (rows.length === 1) return `Your holding ${name} ${move}.`;
  const n = (ok) => shares.filter(ok).length, flat = (r) => Math.abs(r.ch) < 0.001;
  const tally = [[n((r) => !flat(r) && r.ch > 0), "up"], [n((r) => !flat(r) && r.ch < 0), "down"], [n(flat), "flat"]].filter(([k]) => k).map(([k, w]) => `${k} ${w}`).join(", ");
  if (rows.length > 1 && !funds && !ui2) return `Your top holding ${name} ${pct} · portfolio${today ? " today" : ", last session"}: ${tally}.`;
  if (ui2) return `Your ${what}, ${name}, ${top.fund || !today ? "moved" : "is"} ${move}.${tally ? ` Of ${funds ? "your shares" : "what you hold"}: ${tally}.` : ""}`;
  return `Your ${what} ${name} ${move}${tally ? ` · your shares${today ? " today" : ", last session"}: ${tally}` : ""}.`;
}
