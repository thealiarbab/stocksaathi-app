// The owner's own phone app at /live. Nobody else is meant to see that it exists.
// He opens a secret link once; that sets a cookie. vercel.json sends /live here only
// with that cookie or with the link, so for everybody else /live is the site's own 404.
// Only fingerprints stand here. The secret has 256 random bits, so they give nothing away.
import { PAGE, ICONS, CREW, V } from "./_livePage.js";

export const config = { runtime: "edge" };

const SECRET_HASH = "44b8ce3ad4510374e112763a4e2c56273f9b9ec14ca15ac2554a9649d74ca7fc";
const FILES_HASH = "9eed1244516aee767f110e33e86ef988f5ca58e60a69952e3f13af7c06545e30";
const YEAR = 34560000;

async function sha256(text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const filesToken = async (secret) => (await sha256(secret + ":files")).slice(0, 32);

async function notFound(req) {
  let body = "Not found";
  try { body = await (await fetch(new URL("/live", req.url), { redirect: "manual" })).text(); } catch {}
  return new Response(body, { status: 404, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
}

export default async function handler(req) {
  const url = new URL(req.url), q = url.searchParams;
  const base = { "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" };

  const file = q.get("n");
  if (file) {
    const token = q.get("t") || "";
    if ((await sha256(token)) !== FILES_HASH) return notFound(req);
    const keep = { ...base, "Cache-Control": "private, max-age=86400" };
    const picture = (data, type) => new Response(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)), { headers: { ...keep, "Content-Type": type } });
    if (q.get("c")) return picture(CREW, "image/webp");
    if (Object.hasOwn(ICONS, file)) return picture(ICONS[file], "image/png");
    if (file !== "app") return notFound(req);
    const icons = Object.keys(ICONS).flatMap((n) => ["any", "maskable"].map((purpose) => ({ src: `/live/${token}-${n}?v=${V}`, sizes: `${n}x${n}`, type: "image/png", purpose })));
    return new Response(JSON.stringify({ id: "/live", name: "StockSaathi live", short_name: "StockSaathi live", start_url: "/live?app=1", scope: "/live", display: "standalone", background_color: "#181715", theme_color: "#181715", icons }), { headers: { ...keep, "Content-Type": "application/manifest+json" } });
  }

  const cookie = (secret) => `ss_live=${secret}; Path=/live; Max-Age=${YEAR}; HttpOnly; Secure; SameSite=Lax`;
  const fromLink = q.get("k");
  if (fromLink) {
    if ((await sha256(fromLink)) !== SECRET_HASH) return notFound(req);
    return new Response(null, { status: 303, headers: { ...base, Location: "/live", "Cache-Control": "no-store", "Set-Cookie": cookie(fromLink) } });
  }
  const mine = /(?:^|;\s*)ss_live=([^;]+)/.exec(req.headers.get("cookie") || "")?.[1] || "";
  if (!mine || (await sha256(mine)) !== SECRET_HASH) return notFound(req);
  const page = PAGE.replaceAll("__FILES__", await filesToken(mine));
  return new Response(page, { headers: { ...base, "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Set-Cookie": cookie(mine) } });
}
