#!/usr/bin/env node
// New look, More, Lately and the inbox: a fund shows its name, not "MF_1234",
// also when the trades or the notices come after the page has opened. The list
// of funds is asked for four times at most, leaving the page ends that, and a
// page that is gone leaves nothing behind that still listens.
// The site's own pages run on a made-up account, a hundred times faster.
// Run: node scripts/test-names-late.mjs
import { register } from "node:module";

const ROOT = new URL("../js/", import.meta.url).href;
// What the pages need besides their own file and the lists of names.
const OWN = {
  "state.js": `export const getState=()=>globalThis.S, subscribe=(f)=>{globalThis.subs.add(f);return()=>globalThis.subs.delete(f)}, accountKnown=()=>true, pricesOnWay=()=>[], getPortfolioValue=()=>0, setSettings=()=>{};`,
  "features/notifications.js": `export const onInbox=(f)=>{globalThis.subs.add(f);f(globalThis.NOTES);return()=>globalThis.subs.delete(f)}, inboxItems=()=>globalThis.NOTES, unreadCount=()=>0, loadInbox=()=>{}, inboxState=()=>"ready", holdRead=()=>({n:0}), pushSupported=()=>false, pushState=async()=>"", enablePush=async()=>"", needsHomeScreen=()=>false;`,
  "features/limitOrders.js": `export const listPendingOrders=async()=>[], onOrdersChanged=()=>()=>{};`,
  "features/ui2.js": `export const chooseLook=()=>{}, u2View=()=>"";`,
  "data/marketData.js": `export const getQuoteBatch=async()=>({}), onQuotesUpdated=()=>()=>{};`,
  "data/portfolioDay.js": `export const heldNow=()=>[], dayMove=()=>null, dayMoveWords=()=>"", soldOut=()=>[], loadFundMoves=async()=>{};`,
  "data/dividends.js": `export const received=()=>[], rateWords=()=>"", sharesWords=()=>"";`,
  "data/prices.js": `export const marketStatus=()=>({open:true});`,
  "data/splitDay.js": `export const PRICE_ON_ITS_WAY="";`,
  "achievements/ui.js": `export const newestPins=async()=>null;`,
  "pages/reportCardV4.js": `export const gradeNow=async()=>null;`,
  "pages/portfolio/trades.js": `import { getInstrument } from "${ROOT}data/universe.js?RUN"; export const isFund=(s)=>s.startsWith("MF_"), tradeName=(s)=>getInstrument(s)?.name||s, istDay=()=>"2027-01-01", clockWords=()=>"", daysSince=()=>1;`,
  "pages/stock/html.js": `export const escapeHtml=String, escapeAttr=String;`,
  "pages/stock/view2.js": `export const pin=(inst,s)=>"<i>"+(inst?.name||s)+"</i>";`,
  "components/nav.js": `export const logOut=()=>{};`, "components/icons.js": `export const icon=()=>"";`, "components/toast.js": `export const toast=()=>{};`,
  "components/morph.js": `export const morphHtml=(el,html)=>{el.innerHTML=html};`, "navigation.js": `export const go=()=>{};`,
  "components/pickSheet.js": `export const openPickSheet=()=>{};`, "components/askChoice.js": `export const askChoice=()=>{};`,
};
// Every page gets its own run of the lists: the "?" goes on to what it imports.
register("data:text/javascript," + encodeURIComponent(`const OWN = ${JSON.stringify(OWN)};
export async function resolve(s, c, next) {
  const r = await next(s, c), run = /[?](.*)$/.exec(c.parentURL || "")?.[1];
  if (!run || !r.url.startsWith("${ROOT}")) return r;
  const url = r.url.replace(/[?].*$/, "") + "?" + run, file = url.slice("${ROOT}".length).split("?")[0];
  return { url: /[/]pages[/](more|inbox)[.]js[?]/.test(c.parentURL) && OWN[file] ? "own:" + file + "?" + run : url, format: "module", shortCircuit: true };
}
export async function load(u, c, next) {
  if (!u.startsWith("own:")) return next(u, u.startsWith("${ROOT}") ? { ...c, format: "module" } : c);
  const [file, run] = u.slice(4).split("?");
  return { format: "module", source: OWN[file].replace("RUN", run), shortCircuit: true };
}`));

// ---- a browser as small as it gets --------------------------------------------
const later = setTimeout, ears = new Map();
globalThis.window = globalThis;
globalThis.addEventListener = (t, f, o) => { if (!ears.has(t)) ears.set(t, new Map()); ears.get(t).set(f, !!o?.once); };
globalThis.removeEventListener = (t, f) => { ears.get(t)?.delete(f); };
globalThis.dispatchEvent = (e) => { for (const [f, once] of [...(ears.get(e.type) || [])]) { if (once) ears.get(e.type).delete(f); f(e); } return true; };
globalThis.setTimeout = (f, ms, ...a) => later(f, (ms || 0) / 100, ...a);
const el = () => ({ innerHTML: "", textContent: "", hidden: false, setAttribute() {}, removeAttribute() {}, addEventListener() {}, querySelector(s) { return (this.parts ||= {})[s] ||= el(); }, querySelectorAll: () => [] });
globalThis.document = { documentElement: el(), addEventListener() {}, hidden: false };
globalThis.location = new URL("http://127.0.0.1/portfolio");
globalThis.subs = new Set();
let asks = 0, fail = true;
globalThis.fetch = async (u) => {
  if (!/mfFull/.test(u) || /meta/.test(u)) return { ok: false };
  asks++;
  if (fail) throw new TypeError("Failed to fetch");
  return { ok: true, json: async () => [{ symbol: "MF_1", name: "Good Fund", nav: 10, category: "x", kind: "MF" }] };
};

const say = console.log.bind(console);
console.warn = console.info = console.error = () => {};
let n = 0, bad = 0;
const same = (name, got, want) => { n++; const a = JSON.stringify(got), b = JSON.stringify(want); if (a !== b) { bad++; say(`FAIL ${name}\n  got  ${a}\n  want ${b}`); } };
const pause = (ms) => new Promise((r) => later(r, ms));
const until = async (fn) => { for (let i = 0; i < 60 && !fn(); i++) await pause(20); };
const TRADE = { symbol: "MF_1", side: "BUY", qty: 1, pricePaise: 1000, ts: Date.now() };
const NOTE = { id: 1, url: "/stocks/MF_1", title: "Order filled", body: "", kind: "order_filled", category: "orders", read_at: "2027-01-01", created_at: "2027-01-01T05:00:00Z" };
const account = (full) => { globalThis.S = { user: {}, settings: {}, watchlist: [], transactions: full ? [TRADE] : [], holdings: {}, dividends: [] }; globalThis.NOTES = full ? [NOTE] : []; };
const leave = () => dispatchEvent(new Event("ss:navigate"));
const left = () => [[...ears.values()].reduce((a, m) => a + m.size, 0), subs.size];

const PAGES = { More: ["more.js", "renderMore", "[data-late]"], Lately: ["more.js", "renderLately", "[data-log]"], Inbox: ["inbox.js", "renderInbox", null] };
for (const [name, [file, fn, part]] of Object.entries(PAGES)) {
  const draw = (await import(`${ROOT}pages/${file}?${name}`))[fn];
  const open = () => { const m = el(), p = m.firstElementChild = el(); draw(m); return () => (part ? p.querySelector(part) : p).innerHTML; };
  // The list does not load.
  fail = true; asks = 0; account(true);
  let text = open(); await until(() => asks >= 4); await pause(350);
  same(`${name}: the list is asked for four times, not more`, asks, 4);
  same(`${name}: until then the page is there without the name`, text().includes("MF_1"), true);
  leave(); asks = 0; await pause(60);
  same(`${name}: after leaving nothing is asked`, asks, 0);
  open(); await until(() => asks >= 1); await pause(5);
  leave(); asks = 0; await pause(450);
  same(`${name}: left while another try was waiting, it does not come`, asks, 0);
  same(`${name}: nothing listens any more`, left(), [0, 0]);
  // The account comes after the page.
  fail = false; account(false); asks = 0;
  text = open(); await pause(30);
  same(`${name}: nothing to name, nothing asked`, [asks, text().includes("MF_1")], [0, false]);
  account(true); for (const f of [...subs]) f();
  await until(() => text().includes("Good Fund"));
  same(`${name}: the fund that came later has its name`, [text().includes("Good Fund"), asks], [true, 1]);
  leave();
  text = open(); await until(() => text().includes("Good Fund"));
  same(`${name}: and the next time too, without asking again`, [text().includes("Good Fund"), asks], [true, 1]);
  leave();
  same(`${name}: nothing listens at the end`, left(), [0, 0]);
}
say(bad ? `test-names-late: ${bad} failed (${n} checks)` : `test-names-late: ok (${n} checks)`);
process.exit(bad ? 1 : 0);
