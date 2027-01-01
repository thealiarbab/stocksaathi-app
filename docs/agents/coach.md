# Coach (Saathi) and LLM routing

Notes for coding agents. If this file and the code disagree, the code wins: fix this file.

Read before touching: `js/coach/`, `js/pages/chat.js`, `js/components/coachPanel.js`, `js/features/chatCards.js`, `api/chat.js`, `api/ai.js`, `api/_messages.js`.

## LLM routing

- **LLM (live since 20 Oct 2026):** `api/_messages.js` puts a Messages-API
  model (`MESSAGES_MODEL`, default `claude-haiku-5-5`) at the head of EVERY
  chain in `api/chat.js` and `api/ai.js`, translating to/from the OpenAI shape
  the callers use. Route: `VERTEX_MESSAGES=1` = through Vertex (project
  `gen-lang-client-0129344832`, billed on GCP; auth `VERTEX_SA_KEY`, else
  `GEMINI_API_KEY`); any other value with `MESSAGES_API_KEY` set = the vendor's
  own API. **Live route since 1 Dec 2026: the vendor API** (`VERTEX_MESSAGES=0`,
  `MESSAGES_API_KEY` = key `stocksaathi-coach` in the Console org linked to
  the owner's Max plan, which carries $100/month of credits; Start tier,
  Haiku 5.5 400K output tokens/min). Vercel project is
  `stocksaathi`, not the stale `.vercel` link `stock-saathi-jtmn`.
- **Second lane, same model on Vertex (`messages_vertex`):** when the vendor
  API leads, every chain tries `claude-haiku-5-5` through Vertex next, before
  any Gemini lane. It runs only if the lead failed within 5 s (credit gone =
  HTTP 400, rate limit 429, outage 5xx all answer in about a second) and gets
  10 s; a slower failure goes straight to Gemini so the ~25 s edge limit
  holds. Rows in `llm_usage` carry `upstream = 'messages_vertex'`.
  Effort per lane/op lives in `_messages.js` and on each `callLlm`
  call. Tool turns carry an opaque `upstream_blocks` field the client must
  echo (reasoning blocks). privacy.html's processor list must name whichever
  route is live.
- **Cache diagnostics (vendor API only, beta `cache-diagnosis-2026-04-07`):**
  every `/api/chat` Messages call sends `diagnostics.previous_message_id`.
  The server streams the reply id to the client as `upstream_msg_id`;
  `js/coach/agent.js` sends it back as `prev_msg_id` on the next call in the
  same chat (keyed by the chat's first student message). Misses show under
  Console > Caching and as `messages_cache_miss` lines in the Vercel log.
  The small `/api/ai` ops are below the minimum cacheable size and skip it.
- **Time limits in `/api/ai`:** every op answers 504 `{error:"timeout"}`
  at 22 s (`DEADLINE_MS`), under the platform's 25 s first-byte limit.
  `market-mood`, `portfolio-digest` and `report-card` stream on a cache miss
  instead (`streamed()`: a space at once and every 5 s, then the JSON, ended
  by a 45 s hard bound), because the lead's 14 s cap plus the high-effort
  Gemini fallback (up to ~8 s) does not fit 22 s. Their status is 200 from the
  first space on: a failure is `{error}` in the body, and the watcher counts
  the request once when the body ends (`opsDefer`, see ops.md) with the old
  502/504 and the full duration. A cached answer is plain JSON. Test:
  `node scripts/test-ai-stream.mjs` (virtual clock, mocked network). Do not
  shorten the cap or the effort to make a timeout rarer.
- **Removed 1 Dec 2026:** `/api/ai` ops `stock-why` (the stock page card:
  91% of its notes said there was no clear reason) and `trade-nudge`
  (replaced by the instant heads-up line, see behaviour.md) answer 410 with
  no model call. Cost audit and cache keys: admin-and-usage.md.
- **Fallbacks:** Vertex Gemini lanes (`chat`/`fast` -> `gemini-3-flash-preview`,
  `reasoning` -> `gemini-3.1-pro-preview`, `json` -> `gemini-3.1-flash-lite`);
  `api/_models.js` maps retired Gemini IDs to their successors. OpenAI and
  Cerebras sit in the chains but their keys were unset when last checked
  (2026-09-14), and no November call reached them.
  **Groq/Llama is deliberately excluded** (owner's order): never add it back,
  on the server or in the browser. The browser never calls a model vendor
  itself; the old own-key path was removed 1 Dec 2026.

## Coach: how it is wired since 24 Nov 2026 (read before touching it)

Root cause of the old "you pasted the block" / retracted-facts bugs: code
second-guessed the model (keyword routing, facts glued onto the student's
message, a 5,000-word rulebook, reply checkers that rerun the turn). Rules:

- **One lane.** Every /chat and pop-up turn goes to the tool agent
  (`runAgent`, profile `fast`); the model decides what to look up. Never
  route by keywords again. The no-tools stream, its keyword gate
  (`needsLiveData`), its retries and the news prefetch were deleted on
  26 Dec 2026, and so was the off-topic word filter: it answered "how to make
  money" with "not my department" (its cooking rule matched "how to make").
  Both prompts say what is out of scope; the model judges.
- **Facts are a system message.** `api/_messages.js` moves everything from
  `# RUNTIME FACTS` on into a mid-conversation `role: "system"` message right
  after the student's question (same place on every tool hop, so caching and
  replayed thinking blocks stay valid). Never append facts to the user's text.
- **Static facts live in the fixed prompt** (NSE holiday list, About facts):
  never gate what the model sees on words in the question.
- **Briefs:** `SYSTEM_PROMPT` (old, ~5,000 words) for everyone;
  `SYSTEM_PROMPT_LEAN` (~1,000 words) for owner accounts (`isOwner()`) until
  the owner rolls it out. Fix a lesson as a principle or a fact, not as one
  more "never" rule, and prefer a replay test over a reply checker.
- **Tools** (`js/coach/agent.js`): the nine lookups plus `screen_stocks`
  (RPC `coach_screen_stocks_v2`, whole-market ranking over
  `fundamentals_cache`; every row carries price and day move, so a ranking is
  ONE lookup; sector words mapped by `_coach_sector_pattern`),
  `get_market_movers` (RPC `coach_market_movers`, NSE end-of-day file; before
  that evening's file, `moversNow()` ranks the Nifty 100 from today's prices, and
  `pricesNow()` puts today's price into the rows of rankings and comparisons:
  until 30 Dec 2026 "top gainers today" was yesterday's list) and
  `read_chart`.
- **More lookups (24 Nov, matched against the GR-1 recon screenshots):**
  `get_index` (Yahoo index symbols through `/api/history`, which now accepts
  `^NSEI`-style tickers), `read_chart` also returns RSI 14, MACD, the 200-day
  average and the 52-week range and reads an index by name,
  `get_corporate_actions` (`/api/history?...&events=1`), `get_mutual_fund`
  (RPC `coach_mf_lookup` + `/api/mf-history`), `compare_stocks` (RPC
  `coach_fundamentals_batch`: up to 25 companies in one call with each
  sector's median P/E), `get_profit_and_loss` (from state: booked and paper
  profit, first in first out, value over time) and
  `get_popular_on_stocksaathi` (RPC `coach_platform_popular`, counts only).
  Since the second pass against all 28 GR-1 screenshots (24 Nov):
  `get_fii_dii` (RPC `coach_fii_dii`) and `get_ipo_calendar` (RPC
  `coach_ipo_calendar`), both fed by `scripts/market_extras.py`, which the
  `nse-eod` workflow runs on a GitHub runner (NSE blocks Vercel) and posts to
  `/api/admin-ingest-eod` with `kind: "market_extras"` (migration
  `2026-11-24j`; FII/DII history starts 23 Nov 2026, one row a session);
  `estimate_charges_and_tax` (in the browser: STT, exchange and SEBI fees,
  stamp duty, GST, depository fee and capital gains tax on the student's own
  trades, FY 2026-27 rates in `REAL_COSTS`; re-check them after each Budget).
  `get_user_portfolio` also returns money put in, each holding's share, the
  split by sector and totals; `get_profit_and_loss` also returns the same
  money in the Nifty 50 (`benchmarkPl`) and, after 90 days, the yearly rate
  (XIRR). Still not built: option chains (the site has no F&O), price alerts
  and SIPs (the site has neither feature).
- **Cards the model can ask for:** `[[chart]]`, `[[compare]]`, `[[table]]`,
  `[[about]]`, `[[holdings]]` (the student's holdings with a total and the
  sector split; needs `get_user_portfolio` in the same turn) and
  `[[ask: one | two]]` (up to three follow-up questions shown as buttons
  under the newest reply; `m.next`) and `[[journey]]` (the account's value over time, from `state.portfolioHistory`, with a dashed line for the same buys and sells made in the Nifty 50; `warmJourney()` fetches the closes ahead of time). Up to three cards per reply: `m.card` is the first and `m.cards` the rest (the pop-up shows them all too, plus the follow-up buttons; share pages show the first only). The long cards fold down to their title (`data-card-fold`).
- **Chat page layout:** the thread scrolls across the whole pane and the text
  column is centred inside it with padding (never put `max-width` on
  `#chat-messages` again: that put the scrollbar mid-page and killed the
  wheel in the margins). The wheel is forwarded from the top bar and the
  composer; a letter typed with nothing focused starts a message; Page
  Up/Down, Home and End move the thread.
  A new lookup needs: the definition and executor in `agent.js`, a label,
  source line and receipt in `thoughtSteps.js`, a mention in BOTH prompts
  (`persona.js` lean brief, `turnSystem.js` tool section) and a replay case.
- **Replay test set** (`js/coach/replay.js`, card in admin > Coach): real
  failures replayed against the live model with the exact system prompt from
  `js/coach/turnSystem.js`, before any reply checker. Run it before and after
  any change to the prompt, the tools or the facts. `useLeanBrief()` in
  `js/features/preview.js` decides who gets the short brief; on 24 Nov the
  long rulebook passed 20 of 20 and the short brief 17 of 20, so it stays
  owner-only. A case with `hinglish: true` on its turn runs with the Hinglish
  switch on (passed into `runtimeFacts` and `turnLangNote`).
- **News has one door: `js/data/news.js` (27 Dec 2026).** Latest stories
  (`newsFeed.js`), which company a story is about (`newsAbout.js`), news about one
  company (`companyNews.js`), why a stock moved (`coach/whyMove.js`). Pages and
  Saathi import from the door only. `newsMatch.js` finds NAMES in a text;
  `newsAbout.js` decides whose news it is: Saathi's note first (`about`, names
  from the whole article, looked up in the company list), else rules for a second
  meaning (ITC the tax credit), a bank that is only quoted, a list of examples.
  Not sure = no company. Do not add another list of names or a word count for
  good and bad: only the note's `sentiment` is shown, and no note means no label.
  Tests: `test-news-names.mjs`, `test-news-about.mjs`, `test-news-day.py`.
- **A finished day's reports are kept for good:** `/api/news?sym=X&day=Y`
  (bucket `news_day`), saved from noon of the next day, closed after 48 hours,
  never saved empty. `getMoveReason` asks for it, and that is what saves it.
- **What 42 test questions changed (30 Dec 2026):** `get_market_reason` with day
  "this week" / "last week" gives the whole week (`describeWeek`); `get_move_reason`
  adds the companies of the same industry (RPC `coach_peers`), so a fall nobody
  reported on still says whether the whole line of business fell; general news
  carries the app's own index levels (`marketLevels`), but until 18:00 a report's
  final closing level wins, because the exchanges settle the close after 15:30;
  the subject `economy` searches the last published month and quarter by name.
  `scrubAdvice` leaves worked examples alone ("Say you buy 10 shares at ₹500"):
  it used to cut them out of explanations. The dossier has a fund's NAV from the
  first question of a visit.
- **Plain tips are held back too (1 January 2027):** `ADVICE_RULES` in `agent.js` also
  takes out "you should sell", "is a strong buy", "will go up", target prices and the
  Hinglish ones ("bech do"). Each rule has a `but`: how tax and trading work, what
  nobody can know, the student's own target and words in quotes stay. Cases:
  `test-coach-guards.mjs`; add one there with every new rule.
- Tax rates come from `estimate_charges_and_tax`, never from memory.
- **Company news and "why did it move" (26 Dec 2026).** One path:
  `/api/news?sym=X` (`handlers/news.py`: a news search for that company,
  cached 15 min) -> `js/data/companyNews.js` (keeps only stories that name the
  company; `[]` = none found, `null` = could not be loaded, never the same
  thing) -> `js/coach/whyMove.js` (lookup `get_move_reason`: the session asked
  about, the reports of that session, Nifty and sector, volume, how unusual,
  split/dividend/listing day, and `how_to_answer`). `get_market_news` uses the
  same source for a company and the general feed for a topic. The WHOLE market is
  `js/coach/marketDay.js` (30 Dec 2026): `get_market_reason` (indices, sectors,
  Nifty 50 breadth, institutions, world prices, reports of that session),
  `get_policy_news` (SEBI, RBI, Budget, tax, oil and more) and `get_calendar`
  (RPC `coach_calendar`: `company_meetings` from `market_extras.py`,
  `coach_dates`, `market_events`, holidays, IPOs). The stories come from
  `/api/news?topic=KEY[&day=]` (`handlers/_news_topics.py`: a fixed list of
  subjects, the text of the first few articles, the official SEBI and RBI
  feeds). A new subject goes into `TOPICS` there and `SUBJECTS` in
  `marketDay.js`; `scripts/test-market-day.mjs` compares the two. Before this the
  model got the day's general headlines: 0 of 26 real movers got a reason;
  now half do, and the rest have no report. Do not feed general headlines
  into a question about one company.
- **"Why did X move?" is only suggested with a report:** `reportedMove()` in
  companyNews.js picks it for the empty chat (both looks). No report, another
  question.
- **When a question was asked:** `askedPrefixes()` in turnSystem.js puts
  `[asked Wed, 23 Dec, 2:10 pm]` before each question of a chat longer than
  ten minutes. Without it the model took back answers that had been right.
- **Names:** `companyNamed()` in `js/features/stockSearch.js` (the search
  box's engine) resolves a typed name for the slash commands, the lookups and
  `search_stocks`. Do not write another matcher.
- **Reply checkers removed on /chat (24 Nov):** the per-turn "discovery"
  instruction (a keyword gate) and the reruns for an offer to look something
  up, a promise to fetch and a list without prices are gone; the list cases
  passed twice on the replay set without them. The Hinglish rerun in
  `finishReply` went the same day (8 of 8 first answers in casual Hinglish
  with the switch on). Still there: `scrubAdvice`. Do not add
  one back: add the failing chat to the replay set and fix what the model is
  given.
- **Rupee fields reach the model with two decimals.** `capToolResult` in
  `agent.js` pads every numeric `*_inr` value in a lookup result
  (`1351` -> `1351.00`), because JSON drops trailing zeros and the reply then
  dropped the paise. Name a new rupee field `something_inr`.
- **Repaints change only what differs.** `js/components/morph.js`
  (`morphHtml`) replaces `innerHTML =` for the chat message list and the chat
  sidebar, and a background sync refreshes those in place instead of
  rebuilding the page. The portfolio and stock pages use it for the whole
  page (`morphHtml(main, html, { syncInputs: true })`): there, every listener
  a draw attaches goes through a local `on(el, type, fn)` tied to an
  AbortController that the next draw aborts, so a kept node never holds two
  copies. A new per-draw listener on those pages must use `on()`. Use it wherever a list repaints on a timer or a sync
  and its listeners are delegated; a card with the same `data-card` that has
  been drawn is kept as it is.
- **Rankings are a table card, never typed rows.** Screener and movers
  results carry `how_to_show`; the model writes `[[table]]` and
  `js/features/chatCards.js` draws the rows it fetched (`rememberTable` ->
  `extractChartMarker` -> `tableHtml`: sortable, folds after 8 rows, each row
  opens the stock). `cardRecord(m.card)` puts the shown rows back into the
  history in the lookup-record tag, so follow-ups and the figure check see
  them. Replies may also use markdown tables (`renderMarkdown`, kept in sync
  in `chat.js` and `coachPanel.js`).
- **Shape of an answer** (`ANSWER_SHAPE` in `persona.js`, one text for both
  briefs): the content decides between sentences, bullets, steps, a small table
  and headings. Do not write "no lists" or a length anywhere else.
- **Thinking view** (`js/components/thoughtSteps.js`): the page asks for
  `think_view: "titles"` (short titles of the model's steps as
  `delta.reasoning_content`; Vertex gets none, old pages still get summaries).
  ONE line says what is happening, a row per finished lookup shows the value it
  fetched, and the windows of the drawing (`thinkArt.js`) light up. Never show
  the thinking as sentences: it told the answer before the answer. `m.trace` is
  saved for display only and is never sent to the model. Patched in place
  (`paintLiveTrace`), never redrawn.
- **Streaming** (`js/components/reveal.js`): the model writes a whole answer in
  0.2 to 1.5 seconds once it stops thinking (measured 30 Dec 2026), so painting
  what arrives looks like one lump. The page writes it out by the clock, at
  whole words, and `tidyPartial` keeps half-written markdown fit to draw. The
  list stops at the question just asked (`toEnd`), so a long answer is read from
  its start.
- **Chat page:** `/chat/<id>` links, AI titles (`/api/ai?op=chat-title`),
  select-and-quote (`m.quote`), resizable sidebar, `[[about]]` card
  (`chatCards.js`; all links live in the card, the model never types one).
- **Fundamentals fetcher:** `_tickertape.lookup_sid` matches the exact ticker
  only. A loose first-hit fallback once stored another company's numbers
  under 121 symbols.
- **Coach pop-up = the /chat view in a box** (`coachPanel.js` mounts `chat.js` with `{ embedded: true }` into `#coach-embed`; the flat panel code below the `return` in its `render()` no longer runs). Inside it `chat.js` is a guest: page-wide listeners must check `embedded`/`_embedded` (keys only while focus is inside the box, never steal focus), and anything that asks "is it narrow" uses `hostWidth()` in JS and `@container coach (...)` in CSS, never the window width (the box is 300 to 820px on any screen). The round launcher shows on every width and hides only while the pop-up is docked open (>= 1280px).
- **Coach bar charts and activity lists** (`chatCards.js`): `[[bars NAME]]`, `[[bars]]`, `[[orders]]`, `[[trades]]`. The app builds them from rows the account lookups hand over (`rememberActivity` from `get_trade_history`, `get_profit_and_loss`, `get_limit_orders`; `rememberHoldings`), so no number in a card is typed by the model. Booked profit is ONE figure everywhere: `computeTradeStats` (average cost). The screener is `coach_screen_stocks_v3`: sort `net_profit` = market value / P/E in Rs crore, up to 100 rows, one row per company name, EPS and profit rankings drop rows whose EPS and P/E disagree.

## Coach chat (ChatGPT-style; live for everyone since 19 Oct)

- Conversations are documents in `chat_threads` (`doc.messages`, full branch
  tree); `coach_messages` stays a flat per-turn log for analytics. The chat page
  overlays the cloud copy after the coach_messages rebuild (`syncFromCloud`).
- Branching: `js/features/chatBranches.js` (`vers`/`vi` on a branch point).
  Messages moved off screen are tombstoned in `session.pruned` so the
  cross-tab merge in chatSessions.js cannot bring them back.
- An answer belongs to the chat it was asked in: `produceReply` hands that chat
  on, and `afterTurn` saves it, not the one on screen. "Answer again" writes into
  a new version from its first moment, so the old answer is in every saved copy;
  without a new answer the old one stands again. `syncFromCloud` sends a chat up
  only when it holds all the server has (`covers`), else it joins the two
  (`joinLogs`). Two tabs: `mergeStored` takes the other tab's copy when it holds
  all of this one and more, and never replaces a bubble this tab is writing
  (`writing`). Test: `scripts/test-chat-place.mjs`.
- Slash commands and cards: `js/features/chatCards.js` (/chart /compare
  /whatif /portfolio /explain /help); real exchange data only. A command
  with the stock missing answers with choices to tap (`next`); a name it does
  not know goes to the model (`ask`).
- Share links: `chat_shares` + `get_shared_chat()`, public page `/share/<id>`
  (`js/pages/sharedChat.js`, vercel rewrite). Feedback: `chat_feedback`.
  A link that is off stays dead (`upsertShare` never sets `revoked` back;
  sharing again makes a new row). Delete turns off the links of that chat at
  once (`deleteThread`); each visit to the chat page turns off what is still on
  for a deleted chat (`deadLinksOff`): no internet at Delete, another device,
  the app. A delete the server has not confirmed is kept as the chat's number
  only, also over a logout (`noteUntold`), and told at the same student's next
  sign-in or logout (`tellDeleted`). Test: `scripts/test-chat-erase.mjs`.
- Message order: `js/features/chatOrder.js` (nextTs / byTurn /
  repairTurnOrder). logChatTurn writes question then reply, sequentially, with
  the client ts in `payload.ts`; the boot rebuild orders by it. A chat rebuilt
  from coach_messages is `fromLog` and never overwrites chat_threads.
- Charts in answers: the model writes `[[chart SYM 6m]]` / `[[compare A B 1y]]`
  (CHART_TOOL_NOTE, preview only); `extractChartMarker` turns it into a card.
- Projects: `chat_projects` (migration `2026-10-19e`) + `chat_threads.folder`;
  `js/features/chatProjects.js`. Project instructions go into the prompt.
- The coach pop-up (coachPanel.js) has commands, cards, the guide, copy,
  feedback, regenerate/edit of the last turn (tombstones: ss.coachchat.pruned.v1).
- No read-aloud (removed 19 Oct at the owner's request; do not add TTS back).

## Crash-replay shared cache

- A custom replay is built in the browser (`js/features/customCrash.js`) and the first signed-in user to ask writes it to `ai_response_cache` (bucket `crash_replay`) through `/api/ai?op=cache-put`; later users with the same query read that row. `api/_crashGate.js` checks every row on write and again on read: the key must be the hash of the stored query, every shown text (query, title, labels, description, narrations, the id slug) must have no links, handles, phone numbers, markup, tip wording or blocked words, and the frames must follow from the prices. A row that fails is a miss and may be replaced. The admin token (`scripts/pregen-crashes.mjs`) gets no exemption. Test: `node scripts/test-crash-gate.mjs` (`--live <queries.json>` checks production rows).
