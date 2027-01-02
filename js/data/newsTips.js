// =============================================================================
// NO STOCK TIPS IN NEWS. A story that tells people what to buy, sell or hold,
// or what a share "will" be worth, is never shown: not on News, not on a
// share's page, and Saathi does not get it. If in doubt a story is left out.
//
// The ONE list of rules. handlers/news.py reads it from this file and drops the
// stories before they leave the server; js/data/news.js uses isTip() for the
// backup feeds, which the browser reads itself. Each rule must mean the same in
// JavaScript and in Python: no named groups, look-behind of a fixed length, no
// backtick. All are matched without regard to capitals.
// Checked by scripts/test-news-tips.mjs (real headlines, sorted by hand).
// =============================================================================
export const TIP_RULES = [
  // "Best 3 stocks to buy", "4 railway stocks to watch", "last day to buy"
  String.raw`\b(?:stocks?|shares?|scrips?|funds?|etfs?|small-?caps?|mid-?caps?|ipos?|bonds?)\s+(?:[^\s:|]+\s+){0,3}to\s+(?:buy|sell|watch|hold|avoid|accumulate|own|pick|add|bet on|invest)\b(?!\s+back)`,
  String.raw`\bdividend(?:\s+yield)?\s+stocks?\s+(?:for|to)\b|\blast day to buy\b|\bcheck\s+(?:out\s+)?(?:these\s+(?:[^\s:|]+\s+){0,3}(?:stocks?|shares?|funds?|etfs?|levels?|names?|picks?)|key levels)\b|\bstocks?\s+(?:that|which)\s+(?:can|could|may|might)\b|\bbuy\s+(?:these|this)\b`,
  // "buy or sell", "should you buy the dip", "time to accumulate"
  String.raw`\bbuy,?\s+(?:or\s+|and\s+)?(?:sell|hold|avoid|exit|wait)\b|\b(?:sell|hold),?\s+(?:or\s+)?(?:buy|hold|exit|sell)\b|\bbuy\s+(?:more(?!\s+time)|now|the dip|on dips)\b|\bsubscribe\s+or\b|\b(?:apply|invest)\s+or\s+(?:not|avoid|skip)\b`,
  String.raw`\b(?:should|must|can)\s+(?:you|i|we|investors?)\s+(?:[^\s:|]+\s+){0,4}(?:buy|sell|hold|invest|subscribe|apply|exit|accumulate|book)\b`,
  String.raw`\b(?:time|opportunity|chance|reasons?)\s+to\s+(?:buy|sell|accumulate|exit|invest|enter)\b|\b(?:value|good|strong|top|best)\s+buys?\b|\bbuying\s+opportunit|\bwhere\s+to\s+invest\b`,
  // "are better bets", "when investors should buy", "accumulate on dips", "best funds for 2027"
  String.raw`\b(?:better|best|top|safe)\s+bets\b|\baccumulat(?:e|ing)\b[^.;:|]{0,40}\b(?:on dips|on declines|at lower levels)\b|\brecommended\s+(?:(?:model|mutual|index|equity|debt|gold)\s+)?(?:portfolios|funds?)\b|\bbest\s+(?:[^\s:|]+\s+){0,4}(?:funds\s+(?:for|to)|fund\s+for)\b`,
  String.raw`\b(?:when|where|why)\s+(?:should\s+(?:[^\s:|]+\s+){0,2}(?:investors?|you|i|we)|(?:[^\s:|]+\s+){0,2}(?:investors?|you)\s+should)\s+(?:[^\s:|]+\s+){0,2}(?:buy|sell|invest|accumulate)\b`,
  // "stock picks", "stock recommendations", "Broker's Call: Honasa (Buy)"
  String.raw`\b(?:stocks?|shares?|top|sector|funds?|intraday|(?:short|long)[- ]term|new year(?:\s+\d{4})?|\d{4}|diwali|muhurat|samvat(?:\s+\d{4})?|technical|experts?['’]?|analysts?['’]?|brokerages?['’]?)\s+picks?\b(?!\s+up)`,
  String.raw`\b(?:stocks?|shares?)\s+(?:recommendations?|recos?|ideas?)\b|\bintraday\s+(?:stocks?|ideas?|calls?|tips?)\b|\btrading\s+ideas?\b|\bbroker['’]?s['’]?\s+call\b|\bbrokerage\s+(?:views?|calls?|radar)\b|\bbrokerages?['’]?\s+radar\b`,
  String.raw`\brecommend(?:s|ed|ing)?\s+(?:to\s+)?(?:buy|sell|hold|accumulat|avoid)|\brecommend(?:s|ed)?\s+(?:[^\s:|]+\s+){0,2}(?:stocks?|shares?|scrips?)\b|\b(?:experts?|analysts?|brokerages?)\s+recommend\b`,
  // Target prices and how far a share "will" go
  String.raw`\btarget\s+prices?\b|\bprice\s+targets?\b|\bstop[- ]?loss(?:es)?\b|\bmulti-?baggers?\b|\bshare\s+price\s+(?:prediction|forecast)\b|\bwhere\s+(?:could|can|will)\b.{0,40}\b(?:shares?|stock)\b`,
  String.raw`\btargets?\s+(?:of|to|at)\s+(?:rs\.?|₹|inr)\s?[\d,.]+(?!\s*[\d,.]*\s*(?:lakh|crore|cr|trn|bn|mn|billion|trillion|million)\b)`,
  String.raw`\d\s?%\s+(?:upside|downside)\b|\b(?:more|further|see|sees|seeing|limited|potential)\s+(?:upside|downside)\b|\bupside\s+(?:of|potential|left)\b|\b(?:see|sees|eye|eyes|predicts?|expects?)\s+(?:up\s+to\s+)?\d+\s?%\s+(?:[^\s:|]+\s+)?(?:returns?|rally|gains?|surge|jump)\b`,
  // Ratings
  String.raw`\b(?:buy|sell|hold|add|reduce|accumulate|neutral|overweight|underweight|outperform|underperform|equal[- ]?weight)\s+(?:rating|call|tag|stance|recommendation)s?\b|\b(?:overweight|underweight)\b|\binitiat(?:e|es|ed|ing)\s+coverage\b`,
  String.raw`(?:^|[\s:,])['‘“"(](?:strong\s+)?(?:buy|sell|hold|add|reduce|accumulate|neutral|outperform|underperform)[,.]?['’”")]`,
  String.raw`\b(?:upgrad|downgrad)(?:e|es|ed|ing)\b.{0,60}\bto\s+(?:strong\s+)?(?:buy|sell|hold|add|reduce|neutral|accumulate|outperform|underperform)\b`,
  // A broker's word on a share
  String.raw`\b(?:anand rathi|motilal oswal|mofsl|jm financial|nirmal bang|kotak (?:securities|institutional|mf)|icici (?:securities|direct)|hdfc securities|axis (?:securities|direct)|sbi securities|sharekhan|mirae asset|choice(?: (?:broking|equity|institutional))?|nuvama|jefferies|clsa|morgan stanley|goldman sachs|j\.?p\.? ?morgan|citi|ubs|nomura|macquarie|hsbc|bernstein|bofa|emkay|prabhudas lilladher|pl capital|elara|ambit|antique|systematix|religare|lkp|geojit|angel one|bajaj broking|equirus|investec|yes securities|iifl|centrum|ventura|marketsmith)\b.{0,80}\b(?:recommend(?:s|ed)?|(?:sees?|eyes?)\s+(?:up\s+to\s+)?\d|reiterat(?:es|ed)|bullish|bearish|(?:buy|sell)\s+on|picks)\b`,
  // Chart readings sold as forecasts
  String.raw`\bmarubozu\b|\brsi\s+trending\b|\b(?:above|below|crossed|crossing)\s+(?:their\s+)?vwap\b|\b\d+[- ]dmas\b|\b(?:positive|negative)\s+breakouts?\b`,
  String.raw`\b(?:nifty|sensex|market|stocks?)\s+predictions?\b|\bsupport\s+and\s+resistance\b|\bgolden\s+cross|\bdeath\s+cross|\bbreakout\s+stocks?\b|\btrade\s+setup\b|\btech(?:nical)?\s+query\b`,
];
const TIP = new RegExp(TIP_RULES.join("|"), "i");

/** Does this story tell people what to buy or sell? The address counts too:
 *  a paper often keeps "stocks-to-buy" there and not in the headline. */
export function isTip(headline, summary = "", url = "") {
  const slug = String(url || "").split(/[?#]/)[0].replace(/^https?:\/\/[^/]*/i, "").replace(/[-_/]+/g, " ");
  return TIP.test(String(headline || "")) || TIP.test(String(summary || "")) || TIP.test(slug);
}
