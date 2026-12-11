// /vault: owner-only page. Everyone else sees the router's normal "Page not
// found", and so does the owner until the database says yes.
//
// The gate is in the database, not here: owner_vault_stats() (migration
// 2026-12-11a) returns numbers only when is_admin() is true for the signed-in
// caller, and null for anyone else; anon cannot call it. A cold load of
// /vault is served the site's 404.html (HTTP 404, noindex). Not in the
// sitemap, not linked anywhere. Remove by reverting the commit that added it.

import { render404 } from "../router.js";

const fmt = (n) => Number(n || 0).toLocaleString("en-IN");

function istTime(ts) {
  try {
    return new Date(ts).toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata", hour12: false,
      day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
    });
  } catch { return ""; }
}

async function fetchStats() {
  const { sb } = await import("../db/supabase.js");
  const client = await sb();
  if (!client) return null;
  const { data: s } = await client.auth.getSession();
  if (!s?.session?.access_token) return null;
  const { data, error } = await client.rpc("owner_vault_stats");
  if (error || !data || typeof data !== "object") return null;
  return data;
}

function draw(main, st) {
  main.innerHTML = `
    <div class="empty-state">
      <h3>Hey Ali</h3>
      <p class="dim">Only you can see this page.</p>
      <div class="card card-compact">
        <div class="card-head"><h3>Raw signups</h3></div>
        <p><strong data-v="total">${fmt(st.total)}</strong> total</p>
        <p><strong data-v="today">${fmt(st.today)}</strong> today</p>
        <p><strong data-v="last7d">${fmt(st.last7d)}</strong> in the last 7 days</p>
        <p class="dim">Latest signup ${istTime(st.lastAt)} IST. Updated ${istTime(st.asOf)} IST.</p>
      </div>
    </div>
  `;
}

export async function renderVault(main) {
  render404(main);
  const path = location.pathname;
  let st = null;
  try { st = await fetchStats(); } catch { st = null; }
  if (!st || location.pathname !== path || !main.isConnected) return;
  document.title = "Vault | StockSaathi";
  draw(main, st);
}
