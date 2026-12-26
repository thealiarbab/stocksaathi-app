// Every lookup of coach/agent.js. read_chart, compare_stocks, screen_stocks and
// the charges estimate were missing here until 26 Dec 2026: their answers had no
// record, and Saathi later said it had never looked.
const LOOKUP_TOOL_RE = /^(?:get_[a-z0-9_]+|search_stocks|read_chart|compare_stocks|screen_stocks|estimate_charges_and_tax)$/;
const SYMBOL_TOOLS = new Set(["get_stock_price", "get_fundamentals", "get_crypto_price", "search_stocks", "get_move_reason", "read_chart", "get_corporate_actions"]);
const NUMERIC_FACTS = {
  get_stock_price: [
    "price_inr", "prev_close_inr", "day_change_pct", "day_high_inr", "day_low_inr",
    "pe_ratio", "pb_ratio", "market_cap_crore_inr",
  ],
  get_fundamentals: [
    "pe_ratio", "pb_ratio", "eps_ttm_inr", "roe_pct", "market_cap_crore_inr", "dividend_yield_pct",
  ],
  get_move_reason: ["change_pct"],
};

function safeFacts(tool, facts) {
  if (!facts || typeof facts !== "object" || Array.isArray(facts)) return undefined;
  const allowed = NUMERIC_FACTS[tool];
  if (!allowed) return undefined;
  const picked = {};
  for (const key of allowed) {
    const value = facts[key];
    if (value === null || (typeof value === "number" && Number.isFinite(value))) picked[key] = value;
  }
  for (const key of ["symbol", "name", "data_source", "change_on", "session", "close", "price_now", "previous_close"]) {
    if (typeof facts[key] === "string") picked[key] = facts[key].slice(0, 64);
  }
  if (typeof facts.is_live === "boolean") picked.is_live = facts.is_live;
  return Object.keys(picked).length ? picked : undefined;
}

export function normalizeLookupProvenance(records) {
  if (!Array.isArray(records)) return [];
  const seen = new Set();
  const normalized = [];
  for (const record of records) {
    if (!record || typeof record !== "object" || !LOOKUP_TOOL_RE.test(record.tool || "")) continue;
    const status = record.status === "returned" ? "returned" : "failed";
    const subject = SYMBOL_TOOLS.has(record.tool) && typeof record.subject === "string"
      ? record.subject.trim().slice(0, 48)
      : "";
    const facts = status === "returned" ? safeFacts(record.tool, record.facts) : undefined;
    const item = {
      tool: record.tool,
      status,
      ...(subject ? { subject } : {}),
      ...(facts ? { facts } : {}),
      ...(Number.isFinite(record.recordedAt) ? { recordedAt: record.recordedAt } : {}),
    };
    const key = `${item.tool}:${item.subject || ""}:${item.status}`;
    if (seen.has(key)) continue;
    seen.add(key);
    normalized.push(item);
    if (normalized.length >= 12) break;
  }
  return normalized;
}

export function lookupProvenanceContext(records) {
  const normalized = normalizeLookupProvenance(records);
  if (!normalized.length) return "";
  // What this record means is explained once in the fixed system prompt
  // (persona.js, LOOKUP RECORDS). Prose here sat inside the assistant's own
  // past turn, and on 24 Nov the model read it as internals it had "printed".
  return `\n\n<stocksaathi_lookup_provenance>${JSON.stringify(normalized)}</stocksaathi_lookup_provenance>`;
}

export function withLookupProvenance(text, records) {
  return `${String(text || "")}${lookupProvenanceContext(records)}`;
}
