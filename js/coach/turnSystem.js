// =============================================================================
// The system prompt for one coach turn on /chat, in one place: the chat page
// sends it and the replay test set (coach/replay.js) builds the same text, so
// the tests run against exactly what a student gets.
//
//   lean = true   the short brief (SYSTEM_PROMPT_LEAN) + live facts + dossier
//   lean = false  the long rulebook + its add-ons (tool section, tone rule)
// =============================================================================
import { SYSTEM_PROMPT, SYSTEM_PROMPT_LEAN, runtimeFacts } from "./persona.js";
import { marketStatus } from "../data/prices.js";

// The language rule, repeated last in the prompt (it holds better there). The
// Hinglish switch picks the language; nothing guesses it from the student's
// words. One copy, used by the chat page and by the replay test set.
export function turnLangNote(hinglish) {
  return hinglish
    ? `

# THIS TURN: LANGUAGE
Hinglish mode is on. Reply in casual Hinglish: mix everyday Roman Hindi with natural English words and phrases. Keep finance terms like P/E, SIP, NAV, price, profit, company and stock in English. Avoid formal Hindi translations such as 'tulna', 'ummeed', 'nirnay', 'nivesh', 'laabh', 'saalana', 'keemat' and 'moolya'.`
    : `

# THIS TURN: LANGUAGE
Reply in English.`;
}

/**
 * The time a question was asked, for a chat that goes on after a pause. Without
 * it the model read this morning's "the market is closed" as its own mistake
 * and took back an answer that was right (73 times in 14 days). `list`:
 * [{ role, ts }]. Returns one prefix per message, "" for replies and for a
 * chat of a few minutes.
 */
export function askedPrefixes(list) {
  const asked = list.filter((m) => m.role === "user" && Number.isFinite(m.ts));
  const long = asked.length > 1 && asked[asked.length - 1].ts - asked[0].ts > 10 * 60_000;
  return list.map((m) => (long && m.role === "user" && Number.isFinite(m.ts)
    ? `[asked ${new Date(m.ts).toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" })}] ` : ""));
}

export function turnSystem({ lean, hinglish = null, userText = "", dossier = "", chartNote = "", turnLang = "" }) {
  return lean
    ? `${SYSTEM_PROMPT_LEAN}\n\n${runtimeFacts(marketStatus(), userText, { hinglish })}\n\n${dossier}` + chartNote + turnLang
    : `${SYSTEM_PROMPT}\n\n# TOOL USE\nYou have tools for live data: get_stock_price, get_crypto_price, search_stocks, get_market_news (news on a company or a subject), get_move_reason (why one stock rose or fell: its move, the market and its sector that day, and dated news about that company), get_market_reason (why the whole market rose or fell on a day), get_policy_news (SEBI, RBI, Budget, tax, crude oil, the rupee, gold and more), get_calendar (result dates, RBI and Fed meetings, Budget, holidays, IPOs), get_user_portfolio, get_trade_history, get_watchlist, get_limit_orders, get_fundamentals, screen_stocks (rank the whole market by P/E, size, ROE and more), get_market_movers (top gainers, losers, most traded), read_chart (read a stock's price chart, with RSI, MACD and moving averages), get_index (Nifty, Sensex, sector indices, India VIX), get_corporate_actions (dividends, splits, bonuses), get_mutual_fund (a fund's NAV, category, risk and returns), compare_stocks (up to 25 companies in ONE lookup, with each sector's typical P/E: use it for any list of stocks or the student's holdings as a group), get_profit_and_loss (the student's booked and paper profit, returns and value over time), get_popular_on_stocksaathi (what students bought most), get_fii_dii (what foreign and Indian institutions bought and sold, from NSE), get_ipo_calendar (IPOs open now, opening soon and just closed), estimate_charges_and_tax (what the student's trades would cost in a real account: STT, fees, stamp duty, and capital gains tax). USE them whenever the user asks about any specific stock, crypto, market state, company fundamentals (profit, EPS, ROE, P/E, debt, market cap), or their portfolio. Never guess numbers — always call the tool.\n\nCRITICAL: Call tools via the STRUCTURED tool_calls API only. NEVER write literal text like 'CALL search_stocks(...)' or '[Tool call: ...]' or fenced ` + "```tool_calls```" + ` JSON in your visible response. Those are internal scaffolding the user must never see. If you want to call a tool, emit the tool_call JSON block and let the system handle it. Your visible reply either (a) answers the user's question with real data you just received from a tool, or (b) says you'll look it up — never describes the mechanics of looking it up.\n\n${runtimeFacts(marketStatus(), userText, { hinglish })}\n\n${dossier}\n\n# TONE\nTalk like an older sibling who knows this, and give the reply the shape described under HOW AN ANSWER LOOKS.` + chartNote + turnLang;
}
