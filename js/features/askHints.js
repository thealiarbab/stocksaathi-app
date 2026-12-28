// =============================================================================
// ASK HINTS: which companies the AI gets to choose from.
//
// It reads 150 names at most, so a question is first searched for an industry,
// a size or a risk. Whole words only: "it" stands in "profit", and a question
// about rain once handed the AI 150 software companies.
//
// Pure. scripts/test-share-search.mjs runs it in Node.
// =============================================================================

import { isDefence } from "../data/defence.js";
import { sizeOf } from "../data/companySize.js";

// Index membership is a bitmask (scripts/build-universe.mjs): 1 Nifty 50, 2 Nifty 100.
const bit = (inst, b) => (Number(inst.idx) & b) !== 0;
const SIZES = {
  large: (i) => sizeOf(i) === "large", mid: (i) => sizeOf(i) === "mid", small: (i) => sizeOf(i) === "small",
  nifty50: (i) => bit(i, 1), nifty100: (i) => bit(i, 1) || bit(i, 2),
};
const SIZE_WORDS = {
  large: "largecap, large cap, tier 1, tier1, top tier",
  mid: "midcap, mid cap, tier 2, tier2, second tier",
  small: "smallcap, small cap, low cap, microcap, micro cap, penny, penny stock",
  nifty50: "bluechip, blue chip, nifty50, nifty 50, top 50",
  nifty100: "nifty100, nifty 100, top 100",
};
const RISK_WORDS = {
  low: "safe, stable, defensive, steady, conservative, boring, low risk",
  high: "risky, volatile, speculative, aggressive, punt, high risk, momentum",
  med: "moderate, balanced, medium risk",
};
// Each name on the left has to stand in the list of companies as a sector.
const SECTOR_WORDS = {
  "Banking": "bank, banking, psu",
  "Pharma": "pharma, pharmaceutical, drug, medicine",
  "IT Services": "tech, technology, software, saas",
  "Auto": "auto, automobile, car, motor, vehicle, ev, electric vehicle",
  "FMCG": "fmcg, consumer goods",
  "Consumer": "consumer",
  "Consumer Elec": "consumer electronics, appliance, electronic",
  "Metals": "metal, steel, aluminium, copper, mining",
  "Energy": "oil, gas, energy, petroleum, refinery, refineries",
  "Power": "power, electric, electricity, utility, utilities, renewable, solar",
  "Real Estate": "realty, real estate, property, housing",
  "Cement": "cement",
  "Telecom": "telecom, mobile, 5g",
  "Insurance": "insurance, insurer",
  "NBFC": "finance, nbfc, lending, lender, financial, financier",
  "Chemicals": "chemical, specialty, fertilizer, fertiliser, agro, agri, paint, agrochemical",
  "Construction": "infrastructure, infra, construction, builder, epc",
  "Services": "shipping, port, logistics, courier, warehouse, transport, supply chain, media, broadcaster, entertainment, travel, hotel, hospitality, tourism",
  "Aviation": "airline, aviation",
  "Retail": "retail, retailer, ecommerce, e commerce",
  "Internet": "internet",
  "Healthcare": "healthcare, hospital, diagnostic, clinic",
  "Conglomerate": "diversified, conglomerate",
  "ETF": "etf, exchange traded, index fund",
};

const esc = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "[\\s-]+");
const oneOf = (list) => new RegExp(`\\b(?:${list.split(", ").map(esc).join("|")})(?:s|es)?\\b`);
const compiled = (words) => Object.entries(words).map(([k, list]) => [k, oneOf(list)]);
const SIZE_RES = compiled(SIZE_WORDS), RISK_RES = compiled(RISK_WORDS), SECTOR_RES = compiled(SECTOR_WORDS);
// "It" alone is a word of every sentence.
const IT = /^\s*it\s*$|\bit[\s-]+(?:stocks?|shares?|compan(?:y|ies)|sector|industry|services?|firms?)\b|\b(?:nifty|indian|top|best|big|large|mid|small)[\s-]+(?:cap[\s-]+)?it\b(?![\s-]+(?:is|was|has|will))/;

/** (company) => may the AI choose it, or null when the words name no industry,
 *  size or risk. sectors: every sector the list has. */
export function hintsIn(query, sectors = []) {
  const q = String(query || "").toLowerCase();
  const keys = (res) => res.filter(([, re]) => re.test(q)).map(([k]) => k);
  const isDef = /\bdefen[cs]e\b|\bmilitary\b/.test(q);
  const inSector = new Set(keys(SECTOR_RES));
  if (IT.test(q)) inSector.add("IT Services");
  for (const s of sectors) if (s && !/^(other|unknown)$/i.test(s) && new RegExp(`\\b${esc(s.toLowerCase())}\\b`).test(q)) inSector.add(s);
  const sizes = keys(SIZE_RES), risks = new Set(keys(RISK_RES));
  if (!isDef && !inSector.size && !sizes.length && !risks.size) return null;
  return (inst) => (!isDef && !inSector.size || isDef && isDefence(inst) || inSector.has(inst.sector))
    && (!sizes.length || sizes.some((s) => SIZES[s](inst)))
    && (!risks.size || risks.has(inst.risk || "med"));
}
