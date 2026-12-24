// Tests for api/_crashGate.js, the gate on crash-replay rows in the shared cache.
//   node scripts/test-crash-gate.mjs                 # unit cases
//   node scripts/test-crash-gate.mjs --live keys.json # also every production row:
//     keys.json = ["query", ...] or [{ "key", "display" }, ...]; payloads are read
//     through https://stocksaathi.co.in/api/ai?op=cache-get (public, read-only).
import { crashRowProblem, crashQueryHash, textLooksSafe, CRASH_VERSION } from "../api/_crashGate.js";
import { readFileSync } from "node:fs";

let fails = 0;
const ok = (cond, name) => { if (!cond) { fails++; console.log("FAIL", name); } };

// A row the way js/features/customCrash.js buildScenario() makes it.
function slugify(s) {
  return String(s).toUpperCase().replace(/[^A-Z0-9]+/g, "_").slice(0, 24).replace(/^_+|_+$/g, "") || "X";
}
function scenario(hash, closes, { panicDay = 3, title = "Harshad Mehta scam, 1992" } = {}) {
  const startIndex = Math.round(closes[0] * 100) / 100;
  const frames = closes.map((c, i) => {
    const held = Math.round(100000 * (c / startIndex));
    const panic = i < panicDay ? held : Math.round(100000 * (closes[panicDay] / startIndex));
    return { day: i, nifty: Math.round(c), held, panic };
  });
  frames[0].n = "n_custom_0";
  frames[4].n = "n_custom_4";
  const last = frames[frames.length - 1];
  return {
    id: "CUSTOM_" + slugify(title) + "_" + hash.slice(0, 12),
    title, subtitle: "1 Apr 1992 – 30 Jun 1992",
    description: "The Sensex fell after the securities scam came to light in April 1992.",
    startLabel: "1 Apr 1992", endLabel: "30 Jun 1992",
    finalDelta: Math.round(((last.held - last.panic) / last.panic) * 1000) / 10,
    heldEnd: last.held, panicEnd: last.panic, indexDrop: -38.2, recoveryDays: 0, frames,
    narrations: { n_custom_0: "The scam is reported and prices start to slide.", n_custom_4: "Selling spreads to banks." },
    dates: closes.map((_, i) => "1992-04-" + String(i + 1).padStart(2, "0")),
    isCustom: true, _promptVersion: "v2.2026-05-03",
  };
}

const display = "Harshad Mehta 1992";
const key = await crashQueryHash(display);
const closes = [4467.3, 4300.1, 4180.55, 3900.2, 3700, 3650.4, 3800.9, 3500.25, 3600];
const good = scenario(key, closes);
ok(await crashRowProblem({ key, display, payload: good }) === null, "a real row passes");
ok(key === await crashQueryHash("1992 harshad MEHTA"), "query hash ignores order and case");

// A stock in rupees, where whole-number rounding of the price matters most.
const small = [41.2, 40.1, 37.9, 35.05, 33.4, 36.2, 38.75, 40.05, 41.5];
ok(await crashRowProblem({ key, display, payload: scenario(key, small) }) === null, "a low-priced stock passes");

const bad = async (name, mut, d = display, k = key) => {
  const p = structuredClone(good);
  mut(p);
  ok((await crashRowProblem({ key: k, display: d, payload: p })) !== null, name);
};
await bad("link in a narration", (p) => { p.narrations.n_custom_4 = "Join us at t.me/stockpumps for more."; });
await bad("domain in the description", (p) => { p.description += " See bestcalls.in for daily picks."; });
await bad("phone number", (p) => { p.description += " Call 98765 43210."; });
await bad("email", (p) => { p.title = "mail me@x.co for tips"; });
await bad("@handle", (p) => { p.narrations.n_custom_0 = "Follow @pumpking now"; });
await bad("markup", (p) => { p.description = "<img src=x onerror=alert(1)>"; });
await bad("tips wording", (p) => { p.description += " Strong buy, target price 500."; });
await bad("guaranteed returns", (p) => { p.narrations.n_custom_0 = "Guaranteed returns of 40%."; });
await bad("blocked word", (p) => { p.title = "porn crash"; });
await bad("bidi override", (p) => { p.title = "Crash ‮2992"; });
await bad("unknown field", (p) => { p.promo = "hi"; });
await bad("id for another key", (p) => { p.id = "CUSTOM_HARSHAD_000000000000"; });
await bad("id that spells a blocked word", (p) => { p.id = "CUSTOM_PORN_" + key.slice(0, 12); });
ok(await crashRowProblem({ key, display, payload: { ...good, id: "CUSTOM_OLD_TITLE_" + key.slice(0, 12) } }) === null,
   "id from a title tidied later still passes");
await bad("held does not follow the price", (p) => { p.frames[5].held += 5000; });
await bad("panic keeps moving after panic day", (p) => { p.frames[7].panic += 1000; });
await bad("ends do not match frames", (p) => { p.heldEnd += 1; });
await bad("narration nobody shows", (p) => { p.narrations.n_custom_99 = "Hidden text."; });
await bad("frame points at a missing narration", (p) => { p.frames[2].n = "n_custom_2"; });
await bad("frame with an extra field", (p) => { p.frames[1].note = "x"; });
await bad("key is not the query's hash", () => {}, "Reliance crash 2025");
await bad("blocked query", () => {}, "porn 1992", key);
await bad("wrong version format", (p) => { p._promptVersion = "anything"; });
await bad("a version not in use", (p) => { p._promptVersion = "v9.2099-01-01"; });
const text = (f) => readFileSync(new URL(f, import.meta.url), "utf8");
ok(text("../js/features/customCrash.js").includes(`CURRENT_PROMPT_VERSION = "${CRASH_VERSION}"`), "the gate and customCrash.js name the same version");
ok(/import \{[^}]*CURRENT_PROMPT_VERSION[^}]*SYSTEM_PROMPT[^}]*\} from "\.\.\/js\/features\/customCrash\.js"/.test(text("./pregen-crashes.mjs")), "pregen-crashes.mjs takes version and instructions from customCrash.js");

ok(textLooksSafe("India's markets fell 12.5% on 4 Jun 2024; the Nifty recovered by 2.1%.", 200), "ordinary text passes");
ok(textLooksSafe("YES Bank's deposits were protected; the moratorium ran to 18 Mar 2020.", 200), "bank text passes");

if (process.argv.includes("--live")) {
  const list = JSON.parse(readFileSync(process.argv[process.argv.indexOf("--live") + 1], "utf8"));
  let pass = 0;
  for (const item of list) {
    const d = typeof item === "string" ? item : item.display;
    const k = typeof item === "string" ? await crashQueryHash(d) : item.key;
    const r = await fetch(`https://stocksaathi.co.in/api/ai?op=cache-get&bucket=crash_replay&key=${k}`);
    const j = await r.json();
    if (!j.payload) { console.log("live: no payload", k.slice(0, 12)); fails++; continue; }
    const why = await crashRowProblem({ key: k, display: d, payload: j.payload });
    if (why) { console.log("live FAIL", k.slice(0, 12), JSON.stringify(d), why); fails++; } else pass++;
  }
  console.log(`live rows passing: ${pass}/${list.length}`);
}

console.log(fails ? `${fails} failed` : "crash gate: all passed");
process.exit(fails ? 1 : 0);
