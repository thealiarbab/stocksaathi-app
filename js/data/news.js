// =============================================================================
// NEWS: the one door. Every page and Saathi ask here.
//
//   getNews(...)              the latest headlines                  newsFeed.js
//   nameCompanies(stories)    find out which companies they are about, then
//   aboutOf(story)            ... the answer                        newsAbout.js
//   storiesTouching(...)      the stories that matter for some stocks
//   getCompanyNews(sym)       news about one listed company         companyNews.js
//   reportedMove(...)         which of these moves was written about
//   getMoveReason(sym, ...)   why a stock moved in one session      coach/whyMove.js
//
// How a name is recognised in a text is in newsMatch.js, stock tips are kept out
// by newsTips.js, the server side is handlers/news.py.
// =============================================================================

export { getNews, labelSentiment, withUtm, withoutUtm, fmtRelativeTime, findSameStory, withoutTwins } from "./newsFeed.js";
export { nameCompanies, companiesOf, aboutOf, touches, storiesTouching, homeStories } from "./newsAbout.js";
export { getCompanyNews, reportedMove, latestSession } from "./companyNews.js";

/** Loaded when first asked for: prices, indices and dividends come with it. */
export const getMoveReason = (...args) => import("../coach/whyMove.js").then((m) => m.getMoveReason(...args));
