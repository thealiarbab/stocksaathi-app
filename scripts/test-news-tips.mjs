#!/usr/bin/env node
// No stock tips in News (js/data/newsTips.js): what must go, what must stay.
// scripts/test-news-tips.py asks the server's copy the same.
import { readFileSync } from "node:fs";
import { isTip, TIP_RULES } from "../js/data/newsTips.js";
const c = JSON.parse(readFileSync(new URL("./news-tips-cases.json", import.meta.url), "utf8"));
let bad = 0;
const ok = (pass, what) => { if (!pass) { bad++; console.error("FAIL " + what); } };
for (const h of c.out) ok(isTip(h), "still shown: " + h);
for (const h of c.stay) ok(!isTip(h), `dropped: ${h}  (rule ${TIP_RULES.findIndex((r) => new RegExp(r, "i").test(h))})`);
ok(isTip("Three names for Monday", "Here are the stocks to buy this week"), "the teaser counts");
ok(isTip("Three names for Monday", "", "https://x.example/market/stocks-to-buy-today-123.html?a=1"), "the address counts");
ok(!isTip("TCS wins contract", "", "https://x.example/stocks/news/tcs-wins-contract-123.html"), "a normal address");
console.log(bad ? `test-news-tips: ${bad} FAILED` : `test-news-tips: ok (${c.out.length} out, ${c.stay.length} stay)`);
process.exit(bad ? 1 : 0);
