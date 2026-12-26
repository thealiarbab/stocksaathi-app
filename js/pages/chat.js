// =============================================================================
// CHAT — A simple coaching chatbot for teens learning to invest.
// Uses the BYO LLM path (if API key set) or deterministic template responses
// as fallback.
// =============================================================================

import { askChoice } from "../components/askChoice.js";
import { getState, setSetting } from "../state.js";
import { getInstrument, STOCKS } from "../data/universe.js";
import { SYSTEM_PROMPT, SYSTEM_PROMPT_LEAN, matchTemplate, isOffTopic, offTopicRedirect, STARTER_QUESTIONS, runtimeFacts, NO_TOOLS_NOTE } from "../coach/persona.js";
import { marketStatus } from "../data/prices.js";
import { createTrace, traceStep, traceReasoning, liveTraceHtml, paintLiveTrace, foldedTraceHtml, openTraceSheet, freezeTrace } from "../components/thoughtSteps.js";
import { runAgent, streamChat, needsLiveData, logChatTurn, stripToolCallScaffolding, isToolCallOnly, looksLikeLookupOffer, looksLikeFetchPromise, scrubAdvice, prefetchNewsBlock, unsourcedFigures, figureSources, withoutInventedFigures } from "../coach/agent.js";
import { buildDossier } from "../coach/dossier.js";
import { morphHtml } from "../components/morph.js";
import { turnSystem, turnLangNote } from "../coach/turnSystem.js";
import { normalizeLookupProvenance, withLookupProvenance } from "../coach/lookupProvenance.js";
import { getNews } from "../data/news.js";
import { isUi2 } from "../features/ui2.js";
import { icon } from "../components/icons.js";
import { openPickSheet } from "../components/pickSheet.js";
import { emptyHtml2, mountEmpty2 } from "./chat/empty2.js";
import {
  loadSessions, saveSessions, getActiveSession, setActiveSession,
  createNewSession, deleteSessionById, touchActive, clearActiveMessages,
  renameSession, togglePin,
  formatRelative, SESSIONS_KEY,
  displayOrder, setArchived, notePruned, setFolder,
} from "../features/chatSessions.js";
import { nextTs, repairTurnOrder } from "../features/chatOrder.js";
import { isPreview, isOwner, useLeanBrief } from "../features/preview.js";
import { listProjects, getProject, createProject, renameProject, setInstructions, removeProject, syncProjects, projectNote } from "../features/chatProjects.js";
import { forkAt, showVersion, branchInfo, stripVers } from "../features/chatBranches.js";
import { pushThread, pullThreads, upsertShare, listShares, revokeShare, setShareName, sendFeedback } from "../features/chatCloud.js";
import { COMMANDS, isCommand, runCommand, cardHtml, hydrateCards, guideHtml, guideCompactHtml, CHART_TOOL_NOTE, hideChartMarkers, extractChartMarker, rememberTable, cardRecord } from "../features/chatCards.js";
import { toast } from "../components/toast.js";
import { onBackdropClick } from "../components/backdrop.js";
import { logEvent } from "../features/telemetry.js";

// Defense-in-depth: strip any prompt-scaffolding patterns the model might
// leak into its visible reply.
//
// Delegates to the shared stripper in coach/agent.js. That one is the single
// source of truth: it handles the CALL-leak shapes actually seen in the
// production log (parens optional, inline as well as own-line) plus the
// reasoning-preamble paragraphs, which this local copy never caught.
/**
 * Resolve to `promise`'s value, or to null if it takes longer than `ms`.
 * Never rejects.
 *
 * Every retry in this file sits on the path between "the stream finished"
 * and "the composer is re-enabled". An unbounded one strands the user
 * looking at a disabled input and a Stop button that no longer aborts
 * anything. A retry is an optimisation; it must never be able to cost more
 * than it saves.
 */
// Last step for every reply on this page. If the user wrote Hinglish and
// the reply came back in English (C28), ask once more, bounded. Then remove
// any sentence that picks a stock, praises or judges the user's trade,
// nudges the next trade or times the market (C19-C21, scrubAdvice).
// Last step before a reply is shown: the advice scrub. It used to rerun the
// turn when a Hinglish reply did not look casual enough; with the switch on,
// the first answer passed the replay set's Hinglish cases 8 times out of 8
// (24 Nov 2026), so that rerun is gone. Callers still pass their old extra
// arguments; they are ignored.
async function finishReply(text, userText) {
  return scrubAdvice(text, userText, !!getState().settings.hinglish).text;
}

// One short line per tool round, shown while the data loads.
function toolStatus(calls) {
  const arg = (tc) => { try { return JSON.parse(tc?.function?.arguments || "{}"); } catch { return {}; } };
  const syms = [];
  let label = "Looking that up…";
  for (const tc of calls || []) {
    const a = arg(tc), name = tc?.function?.name || "";
    const sym = String(a.symbol || a.ticker || a.coin || "").toUpperCase();
    if ((name === "get_stock_price" || name === "get_crypto_price" || name === "get_fundamentals") && sym) syms.push(sym);
    if (name === "get_user_portfolio") label = "Looking at your portfolio…";
    else if (name === "get_trade_history") label = "Checking your trades…";
    else if (name === "get_watchlist") label = "Opening your watchlist…";
    else if (name === "get_limit_orders") label = "Checking your orders…";
    else if (name === "get_market_news") label = "Reading the latest news…";
    else if (name === "search_stocks") label = "Searching stocks…";
    else if (name === "get_fundamentals") label = `Pulling ${sym || "company"} numbers…`;
  }
  if (syms.length && label === "Looking that up…") {
    const shown = [...new Set(syms)];
    label = `Checking ${shown.slice(0, 3).join(", ")}${shown.length > 3 ? ` and ${shown.length - 3} more` : ""} price${shown.length > 1 ? "s" : ""}…`;
  }
  return label;
}

function withDeadline(promise, ms) {
  return Promise.race([
    Promise.resolve(promise).catch(() => null),
    new Promise((resolve) => setTimeout(() => resolve(null), ms)),
  ]);
}

function stripScaffolding(text) {
  if (!text || typeof text !== "string") return text;
  let s = stripToolCallScaffolding(text);
  s = s.replace(/^[ \t]*You hear:[^\n]*\n?/gmi, "");
  s = s.replace(/^[ \t]*\[internal:[^\]]*\][ \t]*\n?/gmi, "");
  s = s.replace(/^\s+/, "");
  return s.replace(/\n{3,}/g, "\n\n");
}

// sessionsData is the persistent envelope { activeId, sessions: [...] }.
// chatLog is ALWAYS a live reference to the active session's messages array
// so existing push/pop/splice logic throughout this file keeps working —
// the array is mutated in place and chatSessions.saveSessions persists it.
let sessionsData = loadSessions();
let chatLog = getActiveSession(sessionsData).messages;

// Cross-tab sync: when another tab writes a new sessions envelope to
// localStorage, the browser fires a `storage` event on every OTHER tab
// for the same origin. We use that to pull in the remote change so the
// chat doesn't diverge between tabs. We intentionally SKIP applying
// remote updates while this tab has a live stream (m_pending=true) — the
// local stream owns the session and would be clobbered otherwise.
window.addEventListener("storage", (e) => {
  if (e.key !== SESSIONS_KEY || !e.newValue) return;
  if (typeof m_pending !== "undefined" && m_pending) return;
  try {
    const fresh = JSON.parse(e.newValue);
    if (!fresh || !Array.isArray(fresh.sessions) || !fresh.sessions.length) return;
    // Which chat is open is this tab's business: switching chats in another
    // tab must not switch this one (C17).
    const mineActive = sessionsData?.activeId;
    if (mineActive && fresh.sessions.some((s) => s.id === mineActive)) fresh.activeId = mineActive;
    sessionsData = fresh;
    chatLog = getActiveSession(sessionsData).messages;
    // Only re-render if the chat page is currently mounted. renderChat
    // sets up DOM with #chat-messages, so presence of that element is a
    // reliable mount signal.
    if (document.getElementById("chat-messages")) {
      document.dispatchEvent(new CustomEvent("ss:chat-sessions-sync"));
    }
  } catch {}
});

// Same-tab sync from Supabase: when loadAllFromDb hydrates coach chats
// from the DB (e.g. first login on a new device / incognito window), it
// writes to localStorage in THIS tab — storage events don't fire for
// same-tab writes, so we listen for the custom 'ss:coach-sync' event
// that sync.js dispatches. Reload sessions + re-render if mounted.
window.addEventListener("ss:coach-sync", () => {
  if (typeof m_pending !== "undefined" && m_pending) return;
  try {
    sessionsData = loadSessions();
    chatLog = getActiveSession(sessionsData).messages;
    const repaint = () => {
      if (!document.getElementById("chat-messages")) return;
      // The mounted page refreshes itself in place (syncHandler in renderChat).
      document.dispatchEvent(new CustomEvent("ss:chat-sessions-sync"));
    };
    if (isPreview()) {
      // DB hydration rebuilds chats as flat logs. Wait for the richer cloud
      // threads (branches, cards, and ordering) before painting, or tab focus
      // briefly shows that incomplete version.
      syncFromCloud().then(repaint).catch((e) => {
        console.warn("[chat] cloud sync after coach hydration failed:", e);
        repaint();
      });
    } else {
      repaint();
    }
  } catch (e) { console.warn("[chat] ss:coach-sync failed:", e); }
});

function saveChat() {
  // Session's messages array is `chatLog` itself (same reference), so any
  // push/pop done by the renderers is already reflected. We just touch the
  // timestamp + title and persist the whole envelope.
  touchActive(sessionsData);
  saveSessions(sessionsData);
}

function rebindActiveChatLog() {
  chatLog = getActiveSession(sessionsData).messages;
}

function replyFor(text) {
  const state = getState();
  return matchTemplate(text, {
    holdings: state.holdings || {},
    symbolOf: getInstrument,
    newsItems: [],
  });
}

// The element the chat is drawn into: <main> on /chat, or the coach pop-up's
// box, which shows this same view (coachPanel.js).
let _host = null;
// True while the chat is drawn inside the coach pop-up. There it is a guest on
// someone else's page: it must not take keys, focus or scrolling from the page
// behind it (24 Nov 2026: Page Down stopped scrolling every page once the
// pop-up had been opened, and any letter jumped into the hidden chat box).
let _embedded = false;
function chatHost() {
  return (_host && _host.isConnected) ? _host : document.getElementById("main");
}
// "Narrow" is about the box the chat is drawn in, not the window: the pop-up
// is a 380px box on a wide screen, and it needs the phone layout there.
function hostWidth() {
  const w = _host && _host.isConnected ? _host.clientWidth : 0;
  return w > 0 ? Math.min(w, window.innerWidth) : window.innerWidth;
}
// Put the cursor in the box on desktop only (a phone would pop its keyboard).
// In the pop-up, never pull it out of a field on the page behind.
function canAutoFocus() {
  if (window.innerWidth < 1024) return false;
  if (!_embedded) return true;
  const a = document.activeElement;
  if (!a || a === document.body || _host?.contains(a)) return true;
  return !(a.matches?.("input, textarea, select, [contenteditable]"));
}
let _offShort = null;   // the one page-wide shortcut listener, replaced on every draw

// ---- Select and quote (24 Nov 2026) -----------------------------------------
// Select any text in the chat: a small bar offers "Quote" (a chip above the
// box; your next message goes out replying to it) and "Explain" (asks right
// away). The reply button under an answer quotes the whole answer.
const QUOTE_ICON = `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>`;
let pendingQuote = null;
function clipQuote(t) {
  const s = String(t || "").replace(/\s+\n/g, "\n").replace(/[ \t]+/g, " ").trim();
  return s.length > 600 ? s.slice(0, 599) + "…" : s;
}
function quoteChipHtml() {
  if (pendingQuote && _quoteChatId && _quoteChatId !== getActiveSession(sessionsData)?.id) pendingQuote = null;
  if (!pendingQuote) return `<div class="cc-quote-chip" id="cc-quote-chip" hidden></div>`;
  return `<div class="cc-quote-chip" id="cc-quote-chip"><span class="cc-quote-ico" aria-hidden="true">${QUOTE_ICON}</span><span class="cc-quote-t">${escapeHtml(pendingQuote)}</span><button type="button" class="cc-quote-x" aria-label="Remove quote">&times;</button></div>`;
}
let _quoteChatId = null;
function setQuote(q) {
  _quoteChatId = q ? (getActiveSession(sessionsData)?.id || null) : null;
  pendingQuote = q ? clipQuote(q) : null;
  const host = _host?.querySelector("#cc-quote-chip");
  if (!host) return;
  const fresh = document.createElement("div");
  fresh.innerHTML = quoteChipHtml();
  host.replaceWith(fresh.firstElementChild);
  if (pendingQuote) {
    const chip = _host.querySelector("#cc-quote-chip");
    chip.classList.add("is-in");
    _host.querySelector("#chat-input")?.focus();
  }
}
let _selBar = null;
function hideSelBar() { if (_selBar) { _selBar.remove(); _selBar = null; } }
function wireSelectionQuote(root) {
  if (root._quoteWired) return;
  root._quoteWired = true;
  const showFor = () => {
    const sel = window.getSelection();
    const text = sel && !sel.isCollapsed ? sel.toString().trim() : "";
    const msgs = root.querySelector("#chat-messages");
    if (!text || !msgs || !sel.rangeCount) return hideSelBar();
    const range = sel.getRangeAt(0);
    const anc = range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
    if (!anc || !msgs.contains(anc) || !anc.closest(".cc-bubble, .cc-quoted")) return hideSelBar();
    const r = range.getBoundingClientRect();
    if (!r.width && !r.height) return hideSelBar();
    hideSelBar();
    _selBar = document.createElement("div");
    _selBar.className = "cc-selbar";
    _selBar.setAttribute("role", "toolbar");
    _selBar.innerHTML = `<button type="button" data-sel="quote">${QUOTE_ICON}<span>Quote</span></button><span class="cc-selbar-sep" aria-hidden="true"></span><button type="button" data-sel="explain"><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.8v.2"/></svg><span>Explain</span></button>`;
    document.body.appendChild(_selBar);
    const bw = _selBar.offsetWidth, bh = _selBar.offsetHeight;
    const above = r.top - bh - 10 > 8;
    const x = Math.min(window.innerWidth - bw - 8, Math.max(8, r.left + r.width / 2 - bw / 2));
    _selBar.style.left = x + "px";
    _selBar.style.top = (above ? r.top - bh - 10 : r.bottom + 10) + "px";
    _selBar.classList.toggle("is-below", !above);
    _selBar.addEventListener("pointerdown", (e) => e.preventDefault());   // keep the selection
    _selBar.addEventListener("click", (e) => {
      const b = e.target.closest("[data-sel]");
      if (!b) return;
      const kind = b.dataset.sel;
      hideSelBar();
      window.getSelection()?.removeAllRanges();
      setQuote(text);
      if (kind === "explain") {
        const input = root.querySelector("#chat-input");
        const form = root.querySelector("#chat-form");
        if (input && form && !m_pending) { input.value = "Explain this in simple words"; form.requestSubmit(); }
      }
    });
  };
  let t = null;
  const later = () => { clearTimeout(t); t = setTimeout(showFor, 160); };
  root.addEventListener("mouseup", later);
  root.addEventListener("touchend", later, { passive: true });
  document.addEventListener("selectionchange", () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) hideSelBar();
    else if (matchMedia("(pointer: coarse)").matches) later();   // phones: no mouseup
  });
  root.addEventListener("scroll", hideSelBar, true);
  window.addEventListener("resize", hideSelBar);
  root.addEventListener("click", (e) => {
    const x = e.target.closest(".cc-quote-x");
    if (x) { setQuote(null); return; }
    const qb = e.target.closest("[data-quote-msg]");
    if (qb) {
      const body = qb.closest(".cc-row")?.querySelector(".msg-body");
      if (body) setQuote(body.innerText);
    }
  });
}

// Sidebar width (desktop): a drag handle on its right edge (owner, 24 Nov).
const SIDE_W_KEY = "ss.chat.sideW.v1";
const SIDE_MIN = 200, SIDE_MAX = 460, SIDE_DEF = 260;
function readSideW() {
  try { const v = +localStorage.getItem(SIDE_W_KEY); return v >= SIDE_MIN && v <= SIDE_MAX ? v : null; } catch { return null; }
}
function wireSideGrip(root) {
  const cc = root.querySelector(".cc.cc-has-side");
  const grip = root.querySelector(".cc-side-grip");
  if (!cc || !grip) return;
  const saved = readSideW();
  if (saved) cc.style.setProperty("--cc-side-w", saved + "px");
  const set = (w, save) => {
    const v = Math.round(Math.min(SIDE_MAX, Math.max(SIDE_MIN, w)));
    cc.style.setProperty("--cc-side-w", v + "px");
    grip.setAttribute("aria-valuenow", String(v));
    if (save) { try { localStorage.setItem(SIDE_W_KEY, String(v)); } catch {} }
  };
  grip.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    grip.setPointerCapture?.(e.pointerId);
    const left = cc.getBoundingClientRect().left;
    cc.classList.add("is-resizing");
    const move = (ev) => set(ev.clientX - left, false);
    const up = (ev) => {
      set(ev.clientX - left, true);
      cc.classList.remove("is-resizing");
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      grip.removeEventListener("pointercancel", up);
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
    grip.addEventListener("pointercancel", up);
  });
  grip.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const cur = parseInt(getComputedStyle(cc).getPropertyValue("--cc-side-w")) || SIDE_DEF;
    set(cur + (e.key === "ArrowRight" ? 16 : -16), true);
  });
  grip.addEventListener("dblclick", () => {
    cc.style.removeProperty("--cc-side-w");
    try { localStorage.removeItem(SIDE_W_KEY); } catch {}
  });
}

export function renderChat(main, opts = {}) {
  _host = main;
  const embedded = !!opts.embedded;
  _embedded = embedded;
  // A chat link (/chat/<id>) opens that conversation. On a new device the
  // chat may arrive with the cloud sync a moment later, so render() keeps
  // trying until it is there.
  let wantId = !embedded && opts.id ? String(opts.id) : null;
  // A link to a chat this account doesn't have: stop waiting for the sync.
  if (wantId) setTimeout(() => { if (wantId) { wantId = null; try { render(); } catch {} } }, 6000);
  // App-style page: no site footer, only the messages scroll. Not when
  // drawn inside the coach pop-up: the page underneath stays as it is.
  if (!embedded) {
    main.classList.add("main-chat");
    document.body.classList.add("chat-app");
  }
  let updateDraft = null;
  try {
    const rawDraft = sessionStorage.getItem("ss.sw-update-chat-draft.v1");
    if (rawDraft) {
      sessionStorage.removeItem("ss.sw-update-chat-draft.v1");
      const draft = JSON.parse(rawDraft);
      if (draft.path === location.pathname && typeof draft.value === "string") updateDraft = draft;
    }
  } catch (e) {
    console.warn("[chat] couldn't read draft after app update:", e);
  }
  const leaveChat = () => {
    // The router fires ss:navigate for this page too; only undo on a real exit.
    if (/^\/chat(\/|$)/.test(location.pathname)) return;
    main.classList.remove("main-chat");
    document.body.classList.remove("chat-app");
    window.removeEventListener("ss:navigate", leaveChat);
    window.removeEventListener("popstate", leaveChat);
  };
  if (!embedded) {
    window.addEventListener("ss:navigate", () => setTimeout(leaveChat, 0));
    window.addEventListener("popstate", () => setTimeout(leaveChat, 0));
  }
  let renderedActiveId = null;   // set by render(); the sync handler compares it
  render();

  // Cross-tab sync: when the storage event handler (see module scope) pulls
  // in fresh sessionsData from another tab, it fires this custom event so
  // the currently-mounted chat page re-renders with the updated state.
  // Same chat still open: refresh the messages and the chat list in place.
  // A full render() here rebuilt the whole page on every background sync,
  // which is what made /chat blink (24 Nov).
  const syncHandler = () => {
    if (!document.getElementById("chat-messages")) return;
    const act = getActiveSession(sessionsData);
    // The new look's empty page keeps itself up to date (chat/empty2.js).
    const stillEmpty = isUi2() && !act?.messages?.length && !chatLog.length;
    if (act && act.id === renderedActiveId && !wantId && (act.messages?.length || stillEmpty)) {
      if (m_pending) return;
      if (!stillEmpty) { chatLog = act.messages; rerender(); }
      const list = main.querySelector("#cc-list");
      if (list) morphHtml(list, renderChatList());
      const h = main.querySelector(".cc-title");
      if (h) { const t = chatLog.length ? (act.title || noTitle()) : "Saathi"; if (h.textContent !== t) h.textContent = t; }
      return;
    }
    render();
  };
  document.addEventListener("ss:chat-sessions-sync", syncHandler);
  window.addEventListener("ss:navigate", () => {
    document.removeEventListener("ss:chat-sessions-sync", syncHandler);
  }, { once: true });

  function render() {
    const oldInput = main.querySelector("#chat-input");
    const carriedDraft = updateDraft || (oldInput ? {
      value: oldInput.value,
      start: oldInput.selectionStart,
      end: oldInput.selectionEnd,
    } : null);
    updateDraft = null;
    renderedActiveId = getActiveSession(sessionsData)?.id || null;
    const state = getState();
    if (wantId && sessionsData.sessions?.some((x) => x.id === wantId)) {
      sessionsData.activeId = wantId;
      wantId = null;
    }
    const active = getActiveSession(sessionsData);
    // Keep the address bar on this chat's own link (a new, empty chat is
    // plain /chat), so a chat can be bookmarked, shared or reopened.
    if (!embedded && active && !wantId) syncChatUrl();
    // A repaint of the chat on screen (cloud sync, another tab, the language
    // switch) keeps the reader's place; opening a chat starts at the end.
    const prevEl = main.querySelector("#chat-messages");
    const keep = prevEl && prevEl._follow === false && main.dataset.chatId === active.id
      ? prevEl.scrollTop : null;
    main.dataset.chatId = active.id;

    main.innerHTML = `
      <div class="cc cc-has-side ${drawerOpen ? "is-drawer-open" : ""} ${sidebarHidden ? "is-side-hidden" : ""}">
        <aside class="cc-side ${projNow() ? "is-proj" : ""}" id="cc-side" aria-label="Your chats">
          <div class="cc-side-grip" role="separator" aria-orientation="vertical" aria-label="Resize chat list" tabindex="0" title="Drag to resize · double-click to reset"></div>
          <div class="cc-side-top">
            <span class="cc-side-name">${sideName()}</span>
            <button class="cc-side-close" id="cc-side-close" type="button" aria-label="${projNow() ? "Back to past chats" : "Close chat list"}">${isUi2() ? icon("back", { size: 22 }) : "&times;"}</button>
            ${isUi2() ? `<button class="cc-side-dots" id="cc-side-dots" type="button" aria-label="Project options" aria-haspopup="dialog">${icon("dots", { size: 24 })}</button>` : ""}
          </div>
          <button id="chat-new-btn" class="cc-side-new" type="button"${isUi2() ? ' aria-label="New chat"' : ""}>
            ${isUi2() ? `${icon("plus", { size: 24 })}<span>New chat</span>` : `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
            New chat`}
          </button>
          <label class="cc-search">
            <span class="sr-only">Search chats</span>
            <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
            <input id="cc-search" type="search" placeholder="Search chats" autocomplete="off" value="${escapeAttr(sideQuery)}" />
          </label>
          ${isPreview() ? `<button type="button" class="cc-side-guide" data-open-guide>
            ${isUi2() ? icon("slash", { size: 22 }) : `<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m7 8-4 4 4 4"/><path d="m17 8 4 4-4 4"/><path d="m14 4-4 16"/></svg>`}
            ${isUi2() ? "<span>Tools guide<small>What /chart, /compare and the others do</small></span>" + icon("next", { size: 20 }) : "Commands guide"}</button>` : ""}
          <nav class="cc-list" id="cc-list">${renderChatList()}</nav>
        </aside>
        <button class="cc-scrim" id="cc-scrim" type="button" aria-label="Close chat list" tabindex="-1"></button>

        <section class="cc-main">
          <header class="cc-head">
            ${isUi2() && !embedded ? `<a class="cc-chip-btn cc-back" id="cc-back" href="/portfolio" aria-label="Back">${icon("back", { size: 24 })}</a>` : ""}
            <button class="cc-chip-btn cc-menu-btn" id="cc-open-side" type="button" aria-controls="cc-side" aria-expanded="${hostWidth() <= 900 ? drawerOpen : !sidebarHidden}" aria-label="${hostWidth() <= 900 ? (drawerOpen ? "Close chat list" : "Open chat list") : (sidebarHidden ? "Show chat list" : "Hide chat list")}">
              ${isUi2() ? `${icon("replay", { size: 22 })}<span>Chats</span>` : `<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h10"/></svg>
              Chats`}
            </button>
            <div class="cc-id">
              <h1 class="cc-title">${chatLog.length ? escapeHtml(active.title || noTitle()) : "Saathi"}</h1>
            </div>
            <button class="cc-chip-btn coach-lang ${state.settings.hinglish ? "is-on" : ""}" id="cc-lang" type="button" aria-label="Switch reply language to ${state.settings.hinglish ? "English" : "Hinglish (Hindi in Roman script)"}" aria-pressed="${state.settings.hinglish ? "true" : "false"}">${langLabel(state.settings.hinglish)}</button>
            ${isPreview() ? `
            <button class="cc-chip-btn cc-head-share" id="cc-share" type="button" aria-label="Share this chat">
              <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/><path d="m16 6-4-4-4 4"/><path d="M12 2v13"/></svg><span>Share</span>
            </button>
            <button class="cc-chip-btn cc-head-more" id="cc-more" type="button" aria-label="More chat options" aria-haspopup="menu">${isUi2() ? icon("dots", { size: 24 }) : "&middot;&middot;&middot;"}</button>` : ""}
            <button class="cc-chip-btn cc-new cc-head-new" id="chat-new-btn-2" type="button" aria-label="New chat">${isUi2() ? icon("plus", { size: 24 }) : "+"}</button>
          </header>

          <div class="cc-panel chat-card ${chatLog.length ? "" : "is-empty"}">
            <div id="chat-messages" class="chat-messages cc-messages">
              ${renderMessages()}
            </div>

            <div class="cc-slash" id="cc-slash" role="listbox" aria-label="Commands" hidden></div>
            <form id="chat-form" class="composer cc-composer">
              ${isUi2() ? `<div class="cc-ready" role="group" aria-label="Ask next" hidden></div>` : ""}
              ${quoteChipHtml()}
              <div class="composer-shell ${m_pending ? "is-busy" : ""}">
                <textarea
                  id="chat-input"
                  class="composer-input"
                  rows="1"
                  placeholder="${m_pending ? "Type your next message…" : composerHint()}"
                  autocomplete="off"
                  maxlength="2000"
                  aria-label="Message Saathi"
                ></textarea>
                ${isUi2() && isPreview() ? `<button class="cc-slash-btn" id="cc-slash-btn" type="button" aria-label="Tools" aria-controls="cc-slash" aria-expanded="false"><i>${icon("slash", { size: 20 })}</i></button>` : `<button class="cc-tool-btn" id="cc-chart-btn" type="button" title="Ask Saathi to read a stock chart" aria-label="Read a stock chart">
                  <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="m7 14 4-4 3 3 5-6"/></svg>
                  <span>Chart</span>
                </button>`}
                ${m_pending
                  ? `<button class="composer-btn is-stop" id="chat-stop" type="button" title="Stop generating" aria-label="Stop generating">&#9632;</button>`
                  : `<button class="composer-btn" id="chat-send" type="submit" title="Send" aria-label="Send message">${sendFace()}</button>`}
              </div>
            </form>
            <button class="cc-jump" id="cc-jump" type="button" aria-label="Jump to latest message" hidden>
              <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12l7 7 7-7"/></svg>
            </button>
          </div>
          <p class="cc-foot">Saathi can make mistakes. Practice only, not investment advice.</p>
        </section>
      </div>
    `;
    wireSideGrip(main);
    wireSelectionQuote(main);
    paintReady();
    main.querySelector(".cc-ready")?.addEventListener("click", (e) => {
      const b = e.target.closest("[data-ready]");
      if (!b || m_pending) return;
      input.value = b.dataset.ready;
      form.requestSubmit();
    });

    const input = main.querySelector("#chat-input");
    const form = main.querySelector("#chat-form");
    main.querySelector("#cc-lang")?.addEventListener("click", (e) => {
      const on = !getState().settings.hinglish;
      setSetting("hinglish", on);
      e.currentTarget.innerHTML = langLabel(on);
      e.currentTarget.setAttribute("aria-label", `Switch reply language to ${on ? "English" : "Hinglish (Hindi in Roman script)"}`);
      e.currentTarget.classList.toggle("is-on", on);
      e.currentTarget.setAttribute("aria-pressed", on ? "true" : "false");
      // The empty-chat guide is written in the chosen language.
      if (!chatLog.length && isPreview()) { rerender(); fillStarters(main, (q) => { if (m_pending) return; input.value = q; form.requestSubmit(); }); }
    });
    if (!chatLog.length) fillStarters(main, (q) => { if (m_pending) return; input.value = q; form.requestSubmit(); });
    const messagesEl = main.querySelector("#chat-messages");
    if (keep != null) { messagesEl._follow = false; messagesEl.scrollTop = keep; }
    else if (chatLog.length) stickBottom(messagesEl, true);
    // Desktop: auto-focus so the user can start typing. Mobile: don't —
    // focusing an input pops the soft keyboard, and the user hasn't
    // asked for it yet. They can tap the input themselves to start.
    if (canAutoFocus() && !drawerOpen) input.focus();

    // Grows with the text up to ~8 lines, like the big chat apps.
    const fit = () => { input.style.height = "auto"; input.style.height = Math.min(input.scrollHeight, 200) + "px"; input.style.overflowY = input.scrollHeight > 200 ? "auto" : "hidden"; };
    input.addEventListener("input", fit);
    if (carriedDraft && typeof carriedDraft.value === "string") {
      input.value = carriedDraft.value;
      fit();
      input.setSelectionRange(
        Number.isInteger(carriedDraft.start) ? carriedDraft.start : input.value.length,
        Number.isInteger(carriedDraft.end) ? carriedDraft.end : input.value.length,
      );
    }
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        if (!m_pending) form.requestSubmit();
      }
    });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      // A reply is still running: keep what was typed, it sends once it ends.
      if (m_pending) return;
      const text = input.value.trim();
      if (!text) return;
      // The chart button fills in "Read the 3-month chart of " for the student
      // to finish. Sent as is (25 Oct), Saathi had no stock to read.
      if (/\bchart of$/i.test(text)) {
        toast({ kind: "info", message: "Add a stock name after \"chart of\", like TCS or Reliance." });
        input.focus();
        return;
      }
      input.value = "";
      fit();
      main.querySelector(".cc-panel")?.classList.remove("is-empty");
      closeSlash();
      const quote = pendingQuote;
      setQuote(null);
      const userMessage = pushUser(text, quote);
      const submittedSessionId = getActiveSession(sessionsData).id;
      logChatTurn({
        userText: text, assistantText: "", sessionId: submittedSessionId,
        surface: "chat_page", userTs: userMessage.ts,
      });
      cloudSave(true);
      syncChatUrl();
      messagesEl._follow = true;    // sending always goes back to the end
      rerender();
      refreshSide();
      const replyPromise = produceReply(text);
      try {
        await replyPromise;
      } catch (e) {
        console.error("[chat] reply failed:", e);
        const session = sessionsData.sessions.find((s) => s.id === submittedSessionId);
        const userIndex = session?.messages.findIndex((m) => m.role === "user" && m.ts === userMessage.ts) ?? -1;
        if (session && userIndex >= 0) {
          const next = session.messages.slice(userIndex + 1).find((m) => m.role === "user" || m.role === "assistant");
          if (!next || next.role === "user" || (next.streaming && !next.text)) {
            const replyText = "I hit a snag before I could finish that reply. Please try again.";
            if (next?.role === "assistant") {
              next.text = replyText;
              next.streaming = false;
            } else {
              session.messages.splice(userIndex + 1, 0, { role: "assistant", text: replyText, ts: userMessage.ts + 1 });
            }
            saveSessions(sessionsData);
            logChatTurn({
              userText: "", assistantText: replyText, model: "client-error",
              sessionId: submittedSessionId, surface: "chat_page", replyTs: userMessage.ts + 1,
            });
          }
        }
      }
      rerender();
      refreshSide();
      cloudSave(true);
      const cur = getActiveSession(sessionsData);
      const h = main.querySelector(".cc-title"), sub = main.querySelector(".cc-sub");
      if (h && cur?.messages?.length) h.textContent = cur.title || noTitle();
    });

    // Stop-button: aborts the in-flight stream. The sendAndReply handler
    // detects the aborted state, appends a "stopped" suffix, and releases
    // m_pending so the input re-enables.
    main.querySelector("#chat-stop")?.addEventListener("click", () => {
      if (m_abortController) m_abortController.abort();
    });

    messagesEl.addEventListener("click", async (e) => {
      const foldBtn = e.target.closest("[data-trace]");
      if (foldBtn) { openTraceSheet(_traces.get(foldBtn.dataset.trace)); return; }
      const tog = e.target.closest("[data-box-tog]");
      if (tog) {
        const box = tog.closest(".ts-box"), open = !box.classList.contains("is-open");
        _boxOpen.set(tog.dataset.boxTog, open);
        box.classList.toggle("is-open", open);
        box.querySelector(".ts-btog").setAttribute("aria-expanded", String(open));
        return;
      }
      const nextQ = e.target.closest("[data-next-q]");
      if (nextQ) {
        if (m_pending) return;
        input.value = nextQ.dataset.nextQ;
        form.dispatchEvent(new Event("submit"));
        return;
      }
      const copyBtn = e.target.closest("[data-copy]");
      if (!copyBtn) return;
      const body = copyBtn.closest(".cc-row")?.querySelector(".msg-body");
      try {
        await navigator.clipboard.writeText(body?.innerText || "");
        copyBtn.classList.add("is-done");
        copyBtn.lastChild.textContent = "Copied";
        setTimeout(() => { copyBtn.classList.remove("is-done"); copyBtn.lastChild.textContent = "Copy"; }, 1500);
      } catch {}
    });
    // The wheel scrolls the thread from anywhere in the chat pane: the top
    // bar, the strip under the thread, the box you type in. Anything that
    // scrolls by itself (a long draft, a menu) keeps the wheel.
    const pane = main.querySelector(".cc-main");
    pane?.addEventListener("wheel", (e) => {
      if (e.ctrlKey || messagesEl.contains(e.target)) return;
      for (let n = e.target; n && n !== pane; n = n.parentElement) {
        if (n.scrollHeight > n.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(n).overflowY)) return;
      }
      messagesEl.scrollTop += e.deltaMode === 1 ? e.deltaY * 32 : e.deltaY;
    }, { passive: true });
    const jump = main.querySelector("#cc-jump");
    messagesEl.addEventListener("scroll", () => {
      const gap = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight;
      // Scrolled up to read: stop following new text until back at the end.
      // Only a move upwards counts. A chart that arrives between a scroll and
      // this event also leaves a gap, and the list stayed above the new chart.
      const top = messagesEl.scrollTop;
      if (gap < 80) messagesEl._follow = true;
      else if (top < messagesEl._lastTop - 1) messagesEl._follow = false;
      messagesEl._lastTop = top;
      pane?.classList.toggle("is-scrolled", messagesEl.scrollTop > 6);
      jump.hidden = gap < 160;
    }, { passive: true });
    jump.addEventListener("click", () => {
      messagesEl._follow = true;
      messagesEl.scrollTo({ top: messagesEl.scrollHeight, behavior: "smooth" });
    });

    // ---- Preview controls (owner accounts first; see features/preview.js) ----
    if (isPreview()) {
      afterPaint(messagesEl);
      if (!syncFromCloud._started) {
        syncFromCloud._started = true;
        Promise.all([syncFromCloud(), syncProjects()]).then(([a, b]) => { if ((a || b) && document.getElementById("chat-messages")) render(); });
      }

      messagesEl.addEventListener("click", async (e) => {
        const t = e.target.closest("[data-edit],[data-regen],[data-ver],[data-fb],[data-fb-why]");
        if (!t) return;
        const sess = getActiveSession(sessionsData);
        if (t.dataset.fbWhy) {
          const m = chatLog[+t.dataset.idx];
          sendFeedback({ threadId: sess.id, ts: m?.ts, rating: -1, reason: t.dataset.fbWhy, reply: m?.text });
          t.closest(".cc-fb-why")?.replaceWith(Object.assign(document.createElement("div"), { className: "cc-fb-thanks", textContent: "Thanks. That helps Saathi get better." }));
          return;
        }
        if (t.dataset.fb != null) {
          const i = +t.dataset.idx, val = +t.dataset.fb, m = chatLog[i];
          if (!m) return;
          m.fb = m.fb === val ? 0 : val;
          if (m.fb) sendFeedback({ threadId: sess.id, ts: m.ts, rating: val, reply: m.text });
          saveChat(); cloudSave();
          const row = t.closest(".cc-actions-row");
          row.querySelectorAll("[data-fb]").forEach((b) => { const on = +b.dataset.fb === m.fb; b.classList.toggle("is-on", on); b.setAttribute("aria-pressed", on); });
          row.parentElement.querySelector(".cc-fb-why")?.remove();
          if (m.fb === -1) {
            row.insertAdjacentHTML("afterend", `<div class="cc-fb-why" role="group" aria-label="What was wrong?">${["Wrong numbers", "Didn't answer my question", "Too long", "Sounded like a tip", "Something else"]
              .map((r) => `<button type="button" data-fb-why="${escapeAttr(r)}" data-idx="${i}">${escapeHtml(r)}</button>`).join("")}</div>`);
          }
          return;
        }
        if (m_pending) return;
        if (t.dataset.ver != null) {
          const i = +t.dataset.ver, b = branchInfo(chatLog, i);
          if (!b) return;
          const removed = showVersion(chatLog, i, b.cur - 1 + +t.dataset.dir);
          notePruned(sess, removed, chatLog);
          saveChat(); rerender(); cloudSave();
          return;
        }
        if (t.dataset.regen != null) { await regenerate(+t.dataset.regen); return; }
        if (t.dataset.edit != null) startEdit(+t.dataset.edit);
      });

      main.querySelector("#cc-share")?.addEventListener("click", () => {
        const sess = getActiveSession(sessionsData);
        if (!(sess.messages || []).length) { toast({ kind: "info", message: "Send a message first, then share the chat." }); return; }
        openShare(sess);
      });
      main.querySelector("#cc-more")?.addEventListener("click", (e) => {
        e.stopPropagation();
        const btn = e.currentTarget;
        const had = document.querySelector(".cc-head-menu");
        had?.remove();
        if (had) return;
        const sess = getActiveSession(sessionsData);
        // On a phone the new look keeps only the two chat buttons in the bar;
        // the language and Share stand in here.
        const inMenu = isUi2() && !embedded && hostWidth() < 900;
        btn.insertAdjacentHTML("afterend", `<div class="cc-item-menu cc-head-menu" role="menu">
          ${inMenu ? `<button type="button" role="menuitem" data-head="lang">Switch to ${getState().settings.hinglish ? "English" : "Hinglish"}</button>${chatLog.length ? `<button type="button" role="menuitem" data-head="share">Share this chat</button>` : ""}` : ""}
          <button type="button" role="menuitem" data-head="md">Export as Markdown</button>
          <button type="button" role="menuitem" data-head="pdf">Print or save as PDF</button>
          <button type="button" role="menuitem" data-head="links">Shared links</button>
          <button type="button" role="menuitem" data-head="archive">${sess.archived ? "Unarchive" : "Archive"} chat</button>
        </div>`);
        const menu = btn.parentElement.querySelector(".cc-head-menu");
        // The pop-up's top bar clips what hangs below it (only the first item
        // showed), so there the menu sits on the chat pane, under the bar.
        if (embedded) {
          const pane = main.querySelector(".cc-main"), head = btn.closest(".cc-head");
          if (pane && head) { pane.appendChild(menu); menu.classList.add("is-embedded"); menu.style.top = `${head.offsetHeight + 4}px`; }
        }
        menu.addEventListener("keydown", (ev) => { if (ev.key === "Escape") { ev.stopPropagation(); menu.remove(); btn.focus(); } });
        menu.querySelector("button")?.focus();
        menu.addEventListener("click", (ev) => {
          const a = ev.target.closest("[data-head]")?.dataset.head;
          menu.remove();
          if (a === "md") downloadText(`${(sess.title || "chat").replace(/[^a-z0-9]+/gi, "-").slice(0, 40)}.md`, chatMarkdown(sess));
          else if (a === "pdf") printChat(sess);
          else if (a === "links") openSharedLinks();
          else if (a === "lang") main.querySelector("#cc-lang")?.click();
          else if (a === "share") main.querySelector("#cc-share")?.click();
          else if (a === "archive") {
            setArchived(sessionsData, sess.id, !sess.archived);
            pushThread(sess, { now: true });
            toast({ kind: "success", message: sess.archived ? "Chat archived. Find it under Archived in the chat list." : "Chat unarchived." });
            if (sess.archived) newChat(); else render();
          }
        });
        setTimeout(() => document.addEventListener("click", () => menu.remove(), { once: true }), 0);
      });

      // Slash commands: a menu while the box starts with "/".
      const slash = main.querySelector("#cc-slash");
      const slashBtn = main.querySelector("#cc-slash-btn");
      let slashSel = 0, slashAll = false;   // slashAll: opened with the "/" button, whatever stands in the box
      const slashItems = () => {
        if (slashAll) return COMMANDS;
        const v = input.value;
        if (!v.startsWith("/") || /\s/.test(v)) return [];
        return COMMANDS.filter((c) => c.cmd.startsWith(v.toLowerCase()));
      };
      const drawSlash = () => {
        const items = slashItems();
        if (!items.length) { closeSlash(); return; }
        slashSel = Math.min(slashSel, items.length - 1);
        slash.hidden = false;
        slashBtn?.setAttribute("aria-expanded", "true");
        slash.innerHTML = items.map((c, k) => `<button type="button" role="option" aria-selected="${k === slashSel}" data-slash="${escapeAttr(c.cmd)}"><b>${escapeHtml(c.cmd)}</b> <span>${escapeHtml(c.args)}</span><em>${escapeHtml(getState().settings.hinglish ? c.hintHi : c.hint)}</em></button>`).join("");
      };
      // Opened with the button, the words already typed stay behind the command.
      const pickSlash = (cmd) => { input.value = cmd + " " + (slashAll ? input.value.replace(/^\/\S*\s*/, "") : ""); slashAll = false; closeSlash(); fit(); input.focus(); };
      input.addEventListener("input", () => { slashAll = false; drawSlash(); });
      slashBtn?.addEventListener("click", () => {
        const open = !slash.hidden;
        slashAll = !open;
        if (open) closeSlash(); else { slashSel = 0; drawSlash(); }
      });
      input.addEventListener("keydown", (e) => {
        if (slash.hidden) return;
        const items = slashItems();
        if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); slashSel = (slashSel + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length; drawSlash(); }
        else if (e.key === "Tab" || (e.key === "Enter" && items[slashSel] && input.value.trim() !== items[slashSel].cmd)) { e.preventDefault(); e.stopImmediatePropagation(); if (items[slashSel]) pickSlash(items[slashSel].cmd); }
        else if (e.key === "Escape") closeSlash();
      }, true);
      slash.addEventListener("mousedown", (e) => { const b = e.target.closest("[data-slash]"); if (b) { e.preventDefault(); pickSlash(b.dataset.slash); } });

      // Shortcuts: Ctrl/Cmd+Shift+O new chat, Shift+Esc focus the box.
      const onShort = (e) => {
        // In the pop-up, only keys pressed while the cursor is inside it.
        if (embedded && !main.contains(document.activeElement)) return;
        const sheetOpen = () => !!document.querySelector(".term-pop-overlay, .cc-modal, .ts-sheet");
        if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "o") { e.preventDefault(); newChat(); }
        else if (e.shiftKey && e.key === "Escape") { e.preventDefault(); input.focus(); }
        // Esc stops a reply that is being written, unless a menu or sheet is
        // open (Esc closes that first).
        else if (e.key === "Escape" && m_pending && m_abortController && slash.hidden && !sheetOpen()) { e.preventDefault(); m_abortController.abort(); }
        else if (embedded) {
          // Page Up and Page Down move the thread; Home and End stay with the text box.
          if ((e.key === "PageUp" || e.key === "PageDown") && messagesEl.isConnected && !sheetOpen()) {
            e.preventDefault();
            messagesEl.scrollTop += (e.key === "PageDown" ? 1 : -1) * messagesEl.clientHeight * 0.85;
          }
        }
        else if (document.activeElement === document.body && input.isConnected && !sheetOpen()) {
          // Nothing is focused: a letter starts a message (as in ChatGPT and
          // Claude), and the paging keys move the thread.
          if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1 && e.key !== " ") input.focus();
          else if (["PageUp", "PageDown", "Home", "End"].includes(e.key) && messagesEl.isConnected) {
            e.preventDefault();
            const page = messagesEl.clientHeight * 0.85;
            messagesEl.scrollTop = e.key === "Home" ? 0 : e.key === "End" ? messagesEl.scrollHeight
              : messagesEl.scrollTop + (e.key === "PageDown" ? page : -page);
          }
        }
      };
      // One listener at a time: every draw used to add another and only
      // leaving the page removed them.
      _offShort?.();
      document.addEventListener("keydown", onShort);
      const offShort = () => { document.removeEventListener("keydown", onShort); if (_offShort === offShort) _offShort = null; };
      _offShort = offShort;
      window.addEventListener("ss:navigate", offShort, { once: true });
    }

    function closeSlash() {
      const el = main.querySelector("#cc-slash");
      if (el) { el.hidden = true; el.innerHTML = ""; }
      main.querySelector("#cc-slash-btn")?.setAttribute("aria-expanded", "false");
    }

    // Edit a question: an editor in place of the bubble; Send forks the chat.
    function startEdit(i) {
      const m = chatLog[i];
      const row = messagesEl.querySelector(`.cc-row[data-i="${i}"]`);
      if (!m || !row) return;
      const col = row.querySelector(".cc-user-col");
      col.innerHTML = `<div class="cc-edit"><textarea class="cc-edit-box" rows="2" maxlength="2000" aria-label="Edit your message">${escapeHtml(m.text)}</textarea>
        <div class="cc-edit-actions"><button type="button" class="cc-btn cc-btn-ghost" data-edit-cancel>Cancel</button><button type="button" class="cc-btn cc-btn-primary" data-edit-send>Send</button></div></div>`;
      const box = col.querySelector("textarea");
      const grow = () => { box.style.height = "auto"; box.style.height = Math.min(box.scrollHeight, 240) + "px"; };
      grow(); box.focus(); box.setSelectionRange(box.value.length, box.value.length);
      box.addEventListener("input", grow);
      const send = async () => {
        const text = box.value.trim();
        if (!text || text === m.text) { rerender(); return; }
        logEvent("coach", "edit", { surface: "chat_page" });
        const sess = getActiveSession(sessionsData);
        const removed = forkAt(chatLog, i, { role: "user", text, ts: Date.now() });
        notePruned(sess, removed, chatLog);
        saveChat(); rerender(); refreshSide();
        await produceReply(text);
        notePruned(sess, [], chatLog);
        saveChat(); rerender(); refreshSide(); cloudSave(true);
      };
      col.querySelector("[data-edit-cancel]").addEventListener("click", () => rerender());
      col.querySelector("[data-edit-send]").addEventListener("click", send);
      box.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
        if (e.key === "Escape") rerender();
      });
    }

    // Regenerate: the old answer becomes version n-1 of a branch point.
    async function regenerate(i) {
      const head = chatLog[i];
      const q = chatLog[i - 1];
      if (!head || head.role !== "assistant" || !q || q.role !== "user") return;
      logEvent("coach", "regenerate", { surface: "chat_page" });
      const sess = getActiveSession(sessionsData);
      const vers = Array.isArray(head.vers) && head.vers.length ? head.vers.slice() : [];
      const vi = Number.isInteger(head.vi) && vers.length ? head.vi : 0;
      vers[vi] = [stripVers(head), ...chatLog.slice(i + 1)];
      const removed = chatLog.splice(i);
      notePruned(sess, removed, []);
      saveChat(); rerender();
      await produceReply(q.text);
      const nh = chatLog[i];
      if (nh && nh.role === "assistant") {
        vers.push([stripVers(nh), ...chatLog.slice(i + 1)]);
        nh.vers = vers;
        nh.vi = vers.length - 1;
      }
      notePruned(sess, [], chatLog);
      saveChat(); rerender(); cloudSave(true);
    }

    main.querySelector("#cc-back")?.addEventListener("click", (e) => {
      if (window.navigation?.canGoBack) { e.preventDefault(); history.back(); }
    });

    main.querySelector("#cc-chart-btn")?.addEventListener("click", () => {
      if (!/chart/i.test(input.value)) input.value = "Read the 3-month chart of " + input.value.trimStart();
      fit();
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    });

    main.querySelectorAll("[data-q]").forEach(btn => {
      btn.addEventListener("click", async () => {
        if (m_pending) return;
        input.value = btn.dataset.q;
        form.dispatchEvent(new Event("submit"));
      });
    });

    const stopStream = () => {
      if (m_abortController) { try { m_abortController.abort(); } catch {} }
      m_abortController = null;
      m_pending = false;
      m_turn++;   // the stopped turn may still finish; it must not free the box of the next one
    };
    const newChat = (folder = null) => {
      wantId = null;   // his own choice counts more than the link the page still waits for
      stopStream();
      // Reuse an empty chat instead of piling up blank ones.
      const blank = sessionsData.sessions.find(x => !(x.messages || []).length);
      if (blank) setActiveSession(sessionsData, blank.id);
      else createNewSession(sessionsData);
      const fresh = getActiveSession(sessionsData);
      if ((fresh.folder || null) !== (typeof folder === "string" ? folder : null)) setFolder(sessionsData, fresh.id, typeof folder === "string" ? folder : null);
      if (fresh.folder) openProjects.add(fresh.folder);
      rebindActiveChatLog();
      sideQuery = "";
      drawerOpen = false;
      render();
    };
    main.querySelector("#chat-new-btn")?.addEventListener("click", () => newChat());
    main.querySelector("#chat-new-btn-2")?.addEventListener("click", () => newChat());

    // Drawer (phones and narrow windows).
    const setDrawer = (open) => {
      drawerOpen = open;
      main.querySelector(".cc")?.classList.toggle("is-drawer-open", open);
      const toggle = main.querySelector("#cc-open-side");
      toggle?.setAttribute("aria-expanded", open ? "true" : "false");
      toggle?.setAttribute("aria-label", open ? "Close chat list" : "Open chat list");
      if (open && projPage) { projPage = null; refreshSide(); }
      // New look on a phone: the list is a page, and the keyboard would cover half of it.
      if (open) main.querySelector(isUi2() && hostWidth() <= 900 ? "#cc-side-close" : "#cc-search")?.focus();
    };
    main.querySelector("#cc-open-side")?.addEventListener("click", (e) => {
      // By the box's width: in the pop-up the chat list is always a drawer
      // (on a wide screen this button used to do nothing there).
      if (hostWidth() <= 900) {
        setDrawer(!drawerOpen);
        return;
      }
      sidebarHidden = !sidebarHidden;
      main.querySelector(".cc")?.classList.toggle("is-side-hidden", sidebarHidden);
      e.currentTarget.setAttribute("aria-expanded", sidebarHidden ? "false" : "true");
      e.currentTarget.setAttribute("aria-label", sidebarHidden ? "Show chat list" : "Hide chat list");
    });
    main.querySelector("#cc-side-close")?.addEventListener("click", () => { if (projNow()) showProject(null); else setDrawer(false); });
    main.querySelector("#cc-side-dots")?.addEventListener("click", async () => {
      const p = projNow();
      if (!p) return;
      const act = await openPickSheet({ title: p.name, options: [{ value: "instr", label: "Instructions", hint: p.instructions ? p.instructions.slice(0, 60) : "None yet" },
        { value: "rename", label: "Rename" }, { value: "remove", label: "Delete project", hint: "Its chats stay in your chat list" }] });
      if (act) projectAct(act, p.id);
    });
    main.querySelector("#cc-scrim")?.addEventListener("click", () => setDrawer(false));

    const search = main.querySelector("#cc-search");
    search?.addEventListener("input", () => { sideQuery = search.value; refreshSide(); });

    const list = main.querySelector("#cc-list");
    const closeMenus = () => list?.querySelectorAll(".cc-item-menu").forEach(m => m.remove());
    list?.addEventListener("click", (e) => {
      // ---- Projects (preview) ----
      const pj = e.target.closest("[data-proj-instr],[data-proj-new],[data-proj-chat],[data-proj-more],[data-proj-act],[data-move],[data-proj-toggle]");
      if (pj) {
        e.preventDefault(); e.stopPropagation();
        if (pj.dataset.projInstr) { projectAct("instr", pj.dataset.projInstr); return; }
        if (pj.dataset.projToggle) {
          const id = pj.dataset.projToggle;
          if (projPages()) { showProject(id); return; }
          const isOpen = pj.getAttribute("aria-expanded") === "true";
          if (isOpen) openProjects.delete(id); else openProjects.add(id);
          // The open chat's project stays open; collapsing it means "not now".
          if (isOpen) collapsed.add(id); else collapsed.delete(id);
          refreshSide();
          return;
        }
        if (pj.dataset.projNew != null) { askProjectName("New project", "", (name) => { const p = createProject(name); if (p) { openProjects.add(p.id); refreshSide(); } }); return; }
        if (pj.dataset.projChat) { newChat(pj.dataset.projChat); return; }
        if (pj.dataset.projMore) {
          const head = pj.closest(".cc-proj-head");
          const had = head.parentElement.querySelector(":scope > .cc-item-menu");
          closeMenus();
          if (had) return;
          const id = pj.dataset.projMore;
          head.insertAdjacentHTML("afterend", `<div class="cc-item-menu cc-proj-menu" role="menu">
            <button type="button" role="menuitem" data-proj-act="instr" data-id="${escapeAttr(id)}">Instructions</button>
            <button type="button" role="menuitem" data-proj-act="rename" data-id="${escapeAttr(id)}">Rename</button>
            <button type="button" role="menuitem" data-proj-act="remove" data-id="${escapeAttr(id)}" class="is-danger">Delete project</button>
          </div>`);
          return;
        }
        if (pj.dataset.projAct) {
          closeMenus();
          projectAct(pj.dataset.projAct, pj.dataset.id);
          return;
        }
        if (pj.dataset.move != null) {
          const sid = pj.dataset.id, sess = sessionsData.sessions.find(x => x.id === sid);
          closeMenus();
          if (!sess) return;
          const apply = (folder) => { setFolder(sessionsData, sid, folder); pushThread(sess); if (folder) openProjects.add(folder); refreshSide(); };
          if (pj.dataset.move === "__new") askProjectName("New project", "", (name) => { const p = createProject(name); if (p) apply(p.id); });
          else apply(pj.dataset.move || null);
          return;
        }
      }
      const openBtn = e.target.closest("[data-open]");
      const moreBtn = e.target.closest("[data-more]");
      const act = e.target.closest("[data-act]");
      if (act) {
        e.stopPropagation();
        const id = act.dataset.id;
        const sess = sessionsData.sessions.find(x => x.id === id);
        closeMenus();
        if (!sess) return;
        if (act.dataset.act === "pin") { togglePin(sessionsData, id); refreshSide(); if (isPreview()) pushThread(sess); }
        else if (act.dataset.act === "share") openShare(sess);
        else if (act.dataset.act === "archive") {
          setArchived(sessionsData, id, !sess.archived);
          pushThread(sess, { now: true });
          if (sess.archived && sessionsData.activeId === id) newChat(); else refreshSide();
        }
        else if (act.dataset.act === "rename") startRename(id);
        else if (act.dataset.act === "move") {
          const row = list.querySelector(`.cc-item[data-id="${CSS.escape(id)}"]`);
          const ps = listProjects();
          row?.insertAdjacentHTML("beforeend", `<div class="cc-item-menu" role="menu" aria-label="Move to project">
            ${ps.map(p => `<button type="button" role="menuitem" data-move="${escapeAttr(p.id)}" data-id="${escapeAttr(id)}" ${sess.folder === p.id ? 'aria-checked="true"' : ""}>${escapeHtml(p.name)}${sess.folder === p.id ? " ✓" : ""}</button>`).join("")}
            <button type="button" role="menuitem" data-move="__new" data-id="${escapeAttr(id)}">+ New project</button>
            ${sess.folder ? `<button type="button" role="menuitem" data-move="" data-id="${escapeAttr(id)}">Remove from project</button>` : ""}
          </div>`);
          row?.querySelector(".cc-item-menu button")?.focus();
        }
        else if (act.dataset.act === "delete") {
          askDelete(`Delete "${sess.title || "this chat"}"?`, "This can't be undone.", () => {
            if (sessionsData.activeId === id) stopStream();
            if (isPreview()) pushThread({ ...sess, trashed: true }, { now: true });
            deleteSessionById(sessionsData, id);
            rebindActiveChatLog();
            render();
          });
        }
        return;
      }
      if (moreBtn) {
        e.stopPropagation();
        const row = moreBtn.closest(".cc-item");
        const had = row.querySelector(".cc-item-menu");
        closeMenus();
        if (had) return;
        const id = row.dataset.id;
        const sess = sessionsData.sessions.find(x => x.id === id);
        row.insertAdjacentHTML("beforeend", `
          <div class="cc-item-menu" role="menu">
            <button type="button" role="menuitem" data-act="pin" data-id="${escapeAttr(id)}">${sess?.pinned ? "Unpin" : "Pin"}</button>
            <button type="button" role="menuitem" data-act="rename" data-id="${escapeAttr(id)}">Rename</button>
            ${isPreview() ? `<button type="button" role="menuitem" data-act="share" data-id="${escapeAttr(id)}">Share</button>
            <button type="button" role="menuitem" data-act="move" data-id="${escapeAttr(id)}">Move to project</button>
            <button type="button" role="menuitem" data-act="archive" data-id="${escapeAttr(id)}">${sess?.archived ? "Unarchive" : "Archive"}</button>` : ""}
            <button type="button" role="menuitem" data-act="delete" data-id="${escapeAttr(id)}" class="is-danger">Delete</button>
          </div>`);
        row.querySelector(".cc-item-menu button")?.focus();
        return;
      }
      if (openBtn) {
        const id = openBtn.dataset.open;
        drawerOpen = false;
        wantId = null;   // as in newChat
        if (id === sessionsData.activeId) { setDrawer(false); syncChatUrl(); return; }
        stopStream();
        setActiveSession(sessionsData, id);
        rebindActiveChatLog();
        render();
      }
    });
    const onDocClick = (e) => { if (!e.target.closest(".cc-item")) closeMenus(); };
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      if (list?.querySelector(".cc-item-menu")) closeMenus();
      else if (drawerOpen) setDrawer(false);
    };
    document.addEventListener("click", onDocClick);
    document.addEventListener("keydown", onKey);
    // render() runs again on every chat switch; drop this render's listeners
    // when the next one starts or the page is left.
    const off = () => {
      document.removeEventListener("click", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
    cleanupSide?.();
    cleanupSide = off;
    window.addEventListener("ss:navigate", off, { once: true });

    function askProjectName(title, value, done) {
      openModal(`
        <div class="cc-modal-head"><h2>${escapeHtml(title)}</h2><button type="button" class="cc-x" data-close aria-label="Close">&times;</button></div>
        <p class="cc-modal-sub">Keep related chats together, like a school project or a stock you're tracking.</p>
        <input class="cc-modal-input" id="cc-proj-name" maxlength="60" placeholder="e.g. Banking stocks" value="${escapeAttr(value)}" aria-label="Project name">
        <div class="cc-modal-actions"><button type="button" class="cc-btn cc-btn-ghost" data-close>Cancel</button><button type="button" class="cc-btn cc-btn-primary" id="cc-proj-ok">Save</button></div>`, (box, close) => {
        const inp = box.querySelector("#cc-proj-name");
        const ok = () => { const v = inp.value.trim(); if (!v) { inp.focus(); return; } close(); done(v); };
        box.querySelector("#cc-proj-ok").addEventListener("click", ok);
        inp.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); ok(); } });
        setTimeout(() => { inp.focus(); inp.select(); }, 0);
      });
    }
    function projectAct(act, id) {
      const p = getProject(id);
      if (!p) return;
      if (act === "rename") askProjectName("Rename project", p.name, (name) => { renameProject(id, name); refreshSide(); });
      else if (act === "instr") openInstructions(p);
      else if (act === "remove") {
        askDelete(`Delete the project "${p.name}"?`, "Its chats stay, back in your chat list.", () => {
          for (const x of sessionsData.sessions) if (x.folder === id) { setFolder(sessionsData, x.id, null); pushThread(x); }
          removeProject(id);
          refreshSide();
        });
      }
    }
    function showProject(id) {
      const from = projPage;
      projPage = id;
      refreshSide();
      const l = main.querySelector("#cc-list");
      if (l) l.scrollTop = 0;
      (id ? main.querySelector("#cc-side-close") : l?.querySelector(`[data-proj-toggle="${CSS.escape(from || "")}"]`))?.focus({ preventScroll: true });
    }
    function openInstructions(p) {
      openModal(`
        <div class="cc-modal-head"><h2>Instructions for ${escapeHtml(p.name)}</h2><button type="button" class="cc-x" data-close aria-label="Close">&times;</button></div>
        <p class="cc-modal-sub">Saathi follows these in every chat in this project. For example: "I'm 15 and new to this, keep it simple" or "Compare everything with HDFC Bank".</p>
        <textarea class="cc-modal-input cc-modal-area" id="cc-proj-ins" maxlength="1500" rows="5" aria-label="Project instructions">${escapeHtml(p.instructions || "")}</textarea>
        <div class="cc-modal-actions"><button type="button" class="cc-btn cc-btn-ghost" data-close>Cancel</button><button type="button" class="cc-btn cc-btn-primary" id="cc-proj-save">Save</button></div>`, (box, close) => {
        box.querySelector("#cc-proj-save").addEventListener("click", () => {
          setInstructions(p.id, box.querySelector("#cc-proj-ins").value);
          close();
          refreshSide();
          toast({ kind: "success", message: `Saved. Saathi will follow these in "${p.name}".` });
        });
      });
    }

    function startRename(id) {
      const row = list.querySelector(`.cc-item[data-id="${CSS.escape(id)}"]`);
      const sess = sessionsData.sessions.find(x => x.id === id);
      if (!row || !sess) return;
      const btn = row.querySelector("[data-open]");
      btn.outerHTML = `<input class="cc-rename" maxlength="80" value="${escapeAttr(sess.title || "")}" aria-label="Chat name" />`;
      const inp = row.querySelector(".cc-rename");
      inp.focus(); inp.select();
      let done = false;
      const finish = (save) => {
        if (done) return; done = true;
        if (save) {
          renameSession(sessionsData, id, inp.value);
          const renamed = sessionsData.sessions.find(x => x.id === id);
          if (renamed) { renamed.titleEdited = true; saveSessions(sessionsData); }
        }
        if (save && isPreview()) pushThread(sessionsData.sessions.find(x => x.id === id));
        render();
      };
      inp.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter") { ev.preventDefault(); finish(true); }
        if (ev.key === "Escape") { ev.stopPropagation(); finish(false); }
      });
      inp.addEventListener("blur", () => finish(true));
    }

    function refreshSide() {
      const l = main.querySelector("#cc-list");
      if (l) l.innerHTML = renderChatList();
      if (!isUi2()) return;
      main.querySelector("#cc-side")?.classList.toggle("is-proj", !!projNow());
      const name = main.querySelector(".cc-side-name"), back = main.querySelector("#cc-side-close");
      if (name) name.innerHTML = sideName();
      back?.setAttribute("aria-label", projNow() ? "Back to past chats" : "Close chat list");
    }
  }

  // New look, narrow: a project is a page of its own (its instructions, a
  // button, its chats). On wide screens it still folds open in the list.
  function projPages() { return isUi2() && isPreview() && hostWidth() <= 900; }
  function projNow() { return projPages() ? getProject(projPage) : null; }
  function projChats(p) {
    return sessionsData.sessions.filter((x) => x.folder === p.id && !x.archived && (x.messages || []).length).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }
  function sideName() {
    const p = projNow();
    if (!p) return isUi2() ? "Past chats" : "Saathi";
    const n = projChats(p).length;
    return `${escapeHtml(p.name)}<small>Project, ${n} chat${n === 1 ? "" : "s"}</small>`;
  }
  function projectHtml(p) {
    const chats = projChats(p);
    return `<div class="cc-pj">
      <div class="cc-pj-rules"><span>Instructions</span>${p.instructions ? `<p class="t">${escapeHtml(p.instructions)}</p><p>Saathi follows these in every chat in this project.</p>` : `<p>None yet. Saathi follows a project's instructions in every chat inside it.</p>`}
        <button type="button" class="u-pb line cc-pj-edit" data-proj-instr="${escapeAttr(p.id)}">${p.instructions ? "Change" : "Add instructions"}</button></div>
      <button type="button" class="u-pb ask" data-proj-chat="${escapeAttr(p.id)}">${icon("plus", { size: 20 })}New chat in this project</button>
      <h2 class="cc-group-name">Chats</h2>
      ${chats.length ? chats.map((x) => chatItem(x)).join("") : `<p class="cc-list-empty">No chats in this project yet. A chat started here follows the instructions above.</p>`}
    </div>`;
  }

  // Chat list: pinned first, then grouped by last activity.
  function renderChatList() {
    const page = projNow();
    if (page) return projectHtml(page);
    const q = sideQuery.trim().toLowerCase();
    const archived = sessionsData.sessions.filter(x => x.archived && (x.messages || []).length);
    const projects = isPreview() ? listProjects() : [];
    const live = new Set(projects.map(p => p.id));
    const inProject = (x) => x.folder && live.has(x.folder);
    const all = sessionsData.sessions
      .filter(x => !x.archived)
      .filter(x => (x.messages || []).length || x.id === sessionsData.activeId)
      .slice()
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    if (q) {
      const hits = [];
      for (const x of all) {
        const inTitle = (x.title || "").toLowerCase().includes(q);
        const msg = (x.messages || []).find(m => String(m.text || "").toLowerCase().includes(q));
        if (!inTitle && !msg) continue;
        let snip = "";
        if (msg) {
          const t = String(msg.text).replace(/\s+/g, " ");
          const i = t.toLowerCase().indexOf(q);
          snip = (i > 30 ? "…" : "") + t.slice(Math.max(0, i - 30), i + q.length + 50);
        }
        hits.push(chatItem(x, snip));
      }
      return hits.length ? hits.join("") : `<p class="cc-list-empty">No chats match "${escapeHtml(sideQuery.trim())}".</p>`;
    }
    const projHtml = !isPreview() ? "" : `
      <div class="cc-group cc-projects">
        <div class="cc-group-row"><h2 class="cc-group-name">Projects</h2><button type="button" class="cc-proj-add" data-proj-new aria-label="New project">${isUi2() ? "New" : "+ New"}</button></div>
        ${projects.length ? projects.map(p => {
          const chats = all.filter(x => x.folder === p.id);
          const open = !projPages() && (openProjects.has(p.id) || (!collapsed.has(p.id) && getActiveSession(sessionsData)?.folder === p.id));
          return `<div class="cc-project ${open ? "is-open" : ""}" data-proj="${escapeAttr(p.id)}">
            <div class="cc-proj-head">
              <button type="button" class="cc-proj-toggle" data-proj-toggle="${escapeAttr(p.id)}"${projPages() ? "" : ` aria-expanded="${open}"`}>
                <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>
                <span class="cc-proj-name">${escapeHtml(p.name)}</span><span class="cc-proj-n">${isUi2() ? `${chats.length} chat${chats.length === 1 ? "" : "s"}${p.instructions ? ", follows your instructions" : ""}` : chats.length}</span>
              </button>
              <button type="button" class="cc-item-more" data-proj-more="${escapeAttr(p.id)}" aria-label="Options for ${escapeAttr(p.name)}" aria-haspopup="menu">${isUi2() ? icon("dots", { size: 20 }) : "&middot;&middot;&middot;"}</button>
            </div>
            ${open ? `<div class="cc-proj-body">
              <button type="button" class="cc-proj-newchat" data-proj-chat="${escapeAttr(p.id)}">+ New chat in ${escapeHtml(p.name)}</button>
              ${chats.map(x => chatItem(x)).join("")}
              ${p.instructions ? "" : `<button type="button" class="cc-proj-hint" data-proj-act="instr" data-id="${escapeAttr(p.id)}">Add instructions Saathi follows here</button>`}
            </div>` : ""}
          </div>`;
        }).join("") : `<p class="cc-list-empty cc-proj-empty">Group chats by topic. Saathi follows each project's instructions.</p>`}
      </div>`;
    const day = 86400000;
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const today = start.getTime();
    const groups = [["Pinned", []], ["Today", []], ["Yesterday", []], ["Previous 7 days", []], ["Previous 30 days", []], ["Older", []]];
    for (const x of all) {
      if (inProject(x)) continue;          // listed under its project
      const t = x.updatedAt || x.createdAt || 0;
      const g = x.pinned ? 0 : t >= today ? 1 : t >= today - day ? 2 : t >= today - 7 * day ? 3 : t >= today - 30 * day ? 4 : 5;
      groups[g][1].push(x);
    }
    return projHtml + groups.filter(([, xs]) => xs.length).map(([name, xs]) => `
      <div class="cc-group">
        <h2 class="cc-group-name">${name}</h2>
        ${xs.map(x => chatItem(x)).join("")}
      </div>`).join("") + (archived.length ? `
      <details class="cc-group cc-archived">
        <summary class="cc-group-name">Archived (${archived.length})</summary>
        ${archived.map(x => chatItem(x)).join("")}
      </details>` : "");
  }

  function chatItem(x, snip = "") {
    const isActive = x.id === sessionsData.activeId;
    const title = (x.messages || []).length ? (x.title || "New chat") : "New chat";
    const look2 = isUi2();
    if (look2 && !snip) snip = previewLine2(x);
    return `
      <div class="cc-item ${isActive ? "is-active" : ""}" data-id="${escapeAttr(x.id)}">
        <button type="button" class="cc-item-open" data-open="${escapeAttr(x.id)}" ${isActive ? 'aria-current="page"' : ""}>
          <span class="cc-item-title">${escapeHtml(title)}</span>${look2 && (x.messages || []).length ? `<span class="cc-item-when">${x.pinned ? `<span class="cc-item-pin" role="img" aria-label="Pinned">${icon("pin", { size: 16 })}</span>` : ""}<span>${escapeHtml(when2(x.updatedAt || x.createdAt))}</span></span>` : ""}
          ${snip ? `<span class="cc-item-snip">${escapeHtml(snip)}</span>` : ""}
        </button>
        <button type="button" class="cc-item-more" data-more aria-label="Options for ${escapeAttr(title)}" aria-haspopup="menu">${isUi2() ? icon("dots", { size: 20 }) : "&middot;&middot;&middot;"}</button>
      </div>`;
  }

  function rerender() {
    const messagesEl = main.querySelector("#chat-messages");
    if (messagesEl) paintList(messagesEl, renderMessages());
    paintReady();
  }

  function renderMessages() {
    if (!chatLog.length) {
      if (isUi2()) return emptyHtml2(embedded);
      return `
        <div class="cc-empty">
          <h2 class="cc-empty-title">What do you want to understand today?</h2>
          <div class="cc-starters">
            ${STARTER_QUESTIONS.map(q => `<button type="button" class="cc-starter" data-q="${escapeAttr(q)}">${escapeHtml(q)}</button>`).join("")}
          </div>
          ${isPreview() ? `<div class="cc-guide-wrap">${guideCompactHtml()}</div>` : ""}
        </div>
      `;
    }
    return dayLine() + bubbleOrder(chatLog).map(m => renderBubble(m)).join("") +
      (m_pending ? renderTyping() : "");
  }
}

let m_pending = false;
let m_abortController = null;
// One answer at a time. Each turn has a number, and only the newest one may
// free the box: a stopped turn ends later than the next one begins.
let m_turn = 0;
function startTurn() { m_pending = true; return ++m_turn; }
function endTurn(turn) {
  if (turn !== m_turn) return false;
  m_pending = false;
  m_abortController = null;
  return true;
}
const openProjects = new Set();   // projects expanded in the sidebar
const collapsed = new Set();      // ...and ones the user closed
let projPage = null;              // new look, narrow: the project that fills the chat list
let sideQuery = "";
let drawerOpen = false;
let sidebarHidden = false;
let cleanupSide = null;

// ---- Messages ------------------------------------------------------------------
// Preview accounts (isPreview) get the ChatGPT-style controls: edit a question,
// regenerate an answer, ‹ 1/2 › versions (chatBranches.js), feedback,
// cards from slash commands (chatCards.js). Everyone else sees the same
// chat as before.

const I = {
  copy: '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="3"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>',
  edit: '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  regen: '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg>',
  up: '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 10v11H4V10z"/><path d="M7 10l4-8a3 3 0 0 1 3 3v4h5.5a2 2 0 0 1 2 2.3l-1.3 8A2 2 0 0 1 18.2 21H7"/></svg>',
  down: '<svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 14V3h3v11z"/><path d="M17 14l-4 8a3 3 0 0 1-3-3v-4H4.5a2 2 0 0 1-2-2.3l1.3-8A2 2 0 0 1 5.8 3H17"/></svg>',
};

// Preview: the stored order IS the conversation (branches need it). Others:
// displayOrder() repairs pre-19-Oct out-of-order pairs, as before.
function bubbleOrder(messages) {
  return isPreview() ? (messages || []) : displayOrder(messages);
}

function verNav(i) {
  const b = branchInfo(chatLog, i);
  if (!b) return "";
  return `<span class="cc-ver" role="group" aria-label="Version ${b.cur} of ${b.n}">
    <button type="button" class="cc-act cc-ver-btn" data-ver="${i}" data-dir="-1" aria-label="Previous version" ${b.cur === 1 ? "disabled" : ""}>&lsaquo;</button>
    <span class="cc-ver-n">${b.cur}/${b.n}</span>
    <button type="button" class="cc-act cc-ver-btn" data-ver="${i}" data-dir="1" aria-label="Next version" ${b.cur === b.n ? "disabled" : ""}>&rsaquo;</button>
  </span>`;
}

// The reply that just finished, so its follow-up buttons ease in once and
// never again on a later repaint.
let _freshReply = null, _freshAt = 0;

// New look, the list of past chats: the start of Saathi's last answer in plain
// text, and when the chat was last used. Both from the student's own chat.
function previewLine2(x) {
  const m = (x.messages || []).findLast?.((k) => k.role !== "user" && !k.status && k.text);
  if (!m) return "";
  return hideChartMarkers(String(m.text)).replace(/[*_`#>|]+/g, "").replace(/\s+/g, " ").trim().slice(0, 90);
}
// A chat that has no name of its own yet.
/** Ask before something is deleted. The old look keeps the browser's own question. */
function askDelete(title, body, yes) {
  if (!isUi2()) { if (confirm(`${title} ${body}`)) yes(); return; }
  askChoice({ title, body, okLabel: "Delete", cancelLabel: "Keep it", danger: true }).then((a) => { if (a === "ok") yes(); });
}
function noTitle() { return isUi2() ? "New chat" : "Saathi"; }
// The first question is on its way: the header stops being the empty page's.
function nameNewChat() {
  const h = isUi2() && document.querySelector(".cc-title");
  if (h && h.textContent === "Saathi") h.textContent = noTitle();
}
function when2(ms) {
  if (!ms) return "";
  const d = new Date(ms), n = new Date();
  if (d.toDateString() === n.toDateString()) return d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false });
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", ...(d.getFullYear() === n.getFullYear() ? {} : { year: "numeric" }) });
}

const clock2 = (ms) => new Date(ms).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false });
/** "Today", "Yesterday" or the date, above the first message (new look). */
function dayLine() {
  const ts = chatLog.find((m) => m.ts)?.ts;
  if (!isUi2() || !ts) return "";
  const d = new Date(ts), back = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(ts).setHours(0, 0, 0, 0)) / 86400000);
  return `<p class="cc-dayline">${back === 0 ? "Today" : back === 1 ? "Yesterday" : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) })}</p>`;
}

const STOPPED = "I stopped that reply.";
function renderBubble(m) {
  const streamAttr = m.streaming ? ` data-streaming="1"` : "";
  const preview = isPreview();
  const i = preview ? chatLog.indexOf(m) : -1;
  if (m.role === "user") {
    // New look: only the newest question can be changed from here; every one shows its time.
    const newest = isUi2() && !chatLog.slice(i + 1).some((x) => x.role === "user");
    const acts = preview && i >= 0 && !m.streaming && isUi2() ? `
      <div class="cc-actions-row cc-actions-user">
        ${verNav(i)}
        ${m.ts ? `<time class="cc-when">${clock2(m.ts)}</time>` : ""}
      </div>` : preview && i >= 0 && !m.streaming ? `
      <div class="cc-actions-row cc-actions-user">
        ${verNav(i)}
        <button type="button" class="cc-act" data-copy aria-label="Copy message">${I.copy}</button>
        <button type="button" class="cc-act" data-edit="${i}" aria-label="Edit message">${I.edit}<span>Edit</span></button>
      </div>` : "";
    const sentAge = _justSent && _justSent.message === m ? Date.now() - _justSent.at : -1;
    const rise = sentAge >= 0 && sentAge < 500 ? ` is-new" style="--el:${sentAge}ms` : "";
    return `<div class="cc-row cc-row-user${rise}"${streamAttr} data-i="${i}"><div class="cc-user-col">${m.chart ? chartCard(m.chart) : ""}${m.quote ? `<div class="cc-quoted" title="You quoted this"><span class="cc-quoted-bar" aria-hidden="true"></span><span class="cc-quoted-t">${escapeHtml(m.quote)}</span></div>` : ""}${newest && acts ? `<div class="cc-user-line"><button type="button" class="cc-act" data-edit="${i}" aria-label="Edit message">${I.edit}</button>` : ""}<div class="cc-bubble cc-user"><span class="msg-body">${escapeHtml(m.text)}</span></div>${newest && acts ? "</div>" : ""}${acts}</div></div>`;
  }
  const done = !(m.streaming || m.status || !m.text);
  // No answer: a box with one button, without thumbs and Copy.
  const noAnswer = isUi2() && done && preview && i >= 0 && (m.failed || m.text === STOPPED);
  const actions = !done || noAnswer ? "" : preview && i >= 0 ? `
    ${m.unfinished ? `<div class="cc-cut"><span>Not finished</span><button type="button" class="cc-btn cc-again" data-regen="${i}">${I.regen}Ask again</button></div>` : ""}
    <div class="cc-actions-row">
      ${verNav(i)}
      <button type="button" class="cc-act" data-copy aria-label="Copy reply">${I.copy}<span>Copy</span></button>
      <button type="button" class="cc-act" data-quote-msg="${i}" aria-label="Reply to this" title="Reply to this">${QUOTE_ICON}</button>
      <button type="button" class="cc-act" data-regen="${i}" aria-label="Regenerate reply">${I.regen}</button>
      <button type="button" class="cc-act ${m.fb === 1 ? "is-on" : ""}" data-fb="1" data-idx="${i}" aria-pressed="${m.fb === 1}" aria-label="Good reply">${I.up}</button>
      <button type="button" class="cc-act ${m.fb === -1 ? "is-on" : ""}" data-fb="-1" data-idx="${i}" aria-pressed="${m.fb === -1}" aria-label="Bad reply">${I.down}</button>
    </div>` : `
    <div class="cc-actions-row">
      <button type="button" class="cc-act" data-copy aria-label="Copy reply">${I.copy}<span>Copy</span></button>
      <button type="button" class="cc-act" data-quote-msg="${i}" aria-label="Reply to this" title="Reply to this">${QUOTE_ICON}</button>
    </div>`;
  // The first card, then any more the reply asked for (m.cards).
  const card = [m.card, ...(Array.isArray(m.cards) ? m.cards : [])].filter(Boolean).map((c) => cardHtml(c)).join("");
  const body = m.status ? statusHtml(m.text) : renderMarkdown(hideChartMarkers(m.text));
  // A command card already shows its text summary (what the AI and share
  // links read), so that text is for screen readers only. A chart Saathi
  // put under an answer (cardWithText) goes below the answer.
  const textCls = card && !m.cardWithText ? "cc-bubble cc-bot sr-only" : "cc-bubble cc-bot";
  // A streaming reply starts empty while the model thinks (about 3 s at high
  // effort). It used to render as nothing and hide the typing dots, so the
  // chat looked frozen until the first word arrived.
  let textHtml = m.text ? `<div class="${textCls}"><span class="msg-body">${body}</span></div>`
    : m.streaming ? `<div class="cc-bubble cc-bot"><span class="msg-body">${statusHtml("Thinking…")}</span></div>` : "";
  if (m.streaming && m.trace) textHtml = `<div class="cc-bubble cc-bot"><span class="msg-body">${liveBotBody(m)}</span></div>`;
  const fold = !m.streaming && m.trace ? traceBox(m) : "";
  // Tap-to-ask follow-ups, under the newest reply only: an older reply's
  // suggestions are about a conversation that has moved on.
  // The new look puts them above the box instead (readyHtml).
  const next = !isUi2() && done && Array.isArray(m.next) && m.next.length && chatLog[chatLog.length - 1] === m
    ? `<div class="cc-next${m === _freshReply && Date.now() - _freshAt < 1600 ? " is-fresh" : ""}" role="group" aria-label="Ask next">${m.next.map((q) => `<button type="button" class="cc-next-q" data-next-q="${escapeAttr(q)}">${escapeHtml(q)}</button>`).join("")}</div>` : "";
  if (noAnswer) return `<div class="cc-row cc-row-bot" data-i="${i}"><div class="cc-bot-col"><div class="cc-noans"><div>${body}</div><button type="button" data-regen="${i}">${m.text === STOPPED ? "Ask again" : "Try again"}</button></div></div></div>`;
  return `<div class="cc-row cc-row-bot"${streamAttr} data-i="${i}"><div class="cc-bot-col">${fold}${m.cardWithText ? textHtml + card : card + textHtml}${actions}${next}</div></div>`;
}

/** New look: at most three ready questions in one line above the box, only those that fit whole. */
function readyHtml() {
  const m = chatLog[chatLog.length - 1];
  if (!isUi2() || m_pending || m?.role !== "assistant" || m.streaming || !Array.isArray(m.next)) return "";
  return m.next.slice(0, 3).map((q) => `<button type="button" class="cc-ready-q" data-ready="${escapeAttr(q)}">${escapeHtml(q.replace(/^What(?:'s| is) an? (.{3,28})\?$/i, (_, w) => w[0].toUpperCase() + w.slice(1)))}</button>`).join("");
}
function paintReady() {
  const box = chatHost()?.querySelector(".cc-ready");
  if (!box) return;
  const html = readyHtml();
  if (box._html === html) return;
  box._html = html;
  box.innerHTML = html;
  box.hidden = !html;
  const end = box.getBoundingClientRect().right;
  [...box.children].forEach((b, i) => { b.hidden = i > 0 && b.getBoundingClientRect().right > end; });
}

// ---- Scrolling -------------------------------------------------------------------
// The list follows new text only while the reader is at the bottom
// (`_follow`, kept by the scroll listener in render()). Sending a message
// always returns to the bottom. Repaints keep the reader's place.
function composerHint() {
  // Phones: the long hint wrapped to two lines and was clipped (24 Nov).
  const narrow = typeof window !== "undefined" && hostWidth() < 520;
  return isPreview() && !narrow ? "Ask Saathi anything, or type / for tools" : "Ask Saathi anything";
}
/** The arrow on Send: drawn in the new look, a sign in the old one. */
const sendFace = () => (isUi2() ? icon("send", { size: 20 }) : "&#8593;");
function langLabel(hinglishOn) {
  return `<span class="cc-lang-pre">Switch to </span>${hinglishOn ? "English" : "Hinglish"}`;
}
// The address bar follows the open chat: /chat/<id> once it has messages.
function syncChatUrl() {
  try {
    if (!_host || document.body.classList.contains("chat-app") === false) return;
    const active = getActiveSession(sessionsData);
    if (!active) return;
    const want = active.messages?.length ? `/chat/${active.id}` : "/chat";
    if (/^\/chat(\/|$)/.test(location.pathname) && location.pathname.replace(/\/+$/, "") !== want) {
      history.replaceState(history.state, "", want + location.search + location.hash);
    }
  } catch {}
}
function stickBottom(el, force = false) {
  if (!el) return;
  if (force) el._follow = true;
  if (el._follow !== false) el.scrollTop = el.scrollHeight;
}
function paintList(el, html) {
  const top = el.scrollTop;
  // Change only what differs (components/morph.js): a repaint used to throw
  // every bubble away, which replayed card animations and re-fetched charts.
  // The empty state wires its buttons one by one, so it is still replaced.
  if (el.querySelector(":scope > .cc-row") && html.includes('class="cc-row')) morphHtml(el, html);
  else el.innerHTML = html;
  if (el._follow !== false) el.scrollTop = el.scrollHeight;
  else el.scrollTop = top;
  afterPaint(el);
}

// Cards draw after paint; their "ask" buttons send a question. A card grows
// when its chart arrives, so the list re-sticks to the bottom as it does.
function afterPaint(el) {
  if (!el) return;
  if (typeof ResizeObserver === "function") {
    const ro = el._ro || (el._ro = new ResizeObserver(() => stickBottom(el)));
    el.querySelectorAll(".ss-card").forEach((c) => ro.observe(c));
  }
  if (!isPreview()) return;
  hydrateCards(el, { onAsk: askFromCard, onRun: askFromCard, onFill: fillComposer });
}
// The full command guide in a dialog (sidebar "Commands guide", and "What
// each does" on the empty chat's compact row).
function openGuide() {
  openModal(`<div class="cc-modal-head"><h2>${isUi2() ? "Tools" : "Commands"}</h2><button type="button" class="cc-x" data-close aria-label="Close">&times;</button></div>${guideHtml()}`, (box, close) => {
    box.classList.add("cc-modal-guide");
    hydrateCards(box, {
      onRun: (q) => { close(); askFromCard(q); },
      onFill: (t) => { close(); fillComposer(t); },
    });
  });
}
document.addEventListener("click", (e) => {
  if (e.target.closest("[data-open-guide]") && document.getElementById("chat-messages")) { e.preventDefault(); openGuide(); }
});


function fillComposer(text) {
  const input = document.getElementById("chat-input");
  if (!input) return;
  input.value = text;
  input.focus();
  input.setSelectionRange(text.length, text.length);
  input.dispatchEvent(new Event("input"));
}
function askFromCard(q) {
  const input = document.getElementById("chat-input");
  const form = document.getElementById("chat-form");
  if (!input || !form || m_pending) return;
  input.value = q;
  form.requestSubmit();
}

function cloudSave(now = false) {
  if (!isPreview()) return;
  try { pushThread(getActiveSession(sessionsData), { now }); } catch {}
}

// The cloud copy (chat_threads) wins for every chat it has; chats only this
// device has are uploaded. Returns true when anything on screen changed.
let _cloudSyncing = null;
function syncFromCloud() {
  if (_cloudSyncing) return _cloudSyncing;
  _cloudSyncing = (async () => {
    const threads = await pullThreads();
    let changed = false;
    const byId = new Map(sessionsData.sessions.map((x) => [x.id, x]));
    const cloudIds = new Set();
    for (const t of threads) {
      cloudIds.add(t.id);
      const local = byId.get(t.id);
      if (repairTurnOrder(t.messages)) pushThread(t);   // stored flipped before 19 Oct
      if (t.trashed) {
        if (local) { deleteSessionById(sessionsData, t.id); changed = true; }
        continue;
      }
      // A chat rebuilt from the flat coach_messages log (fromLog) never beats
      // the cloud document: it has no cards or versions, and before 19 Oct
      // its order came from insert times. Uploading it is how replies ended
      // up above their questions in chat_threads.
      const cloudNewestTs = Math.max(0, ...t.messages.map((m) => Number(m?.ts) || 0));
      const hasUnuploadedUser = local?.messages?.some((m) => m.role === "user" && (m.ts || 0) > cloudNewestTs);
      if (local && !local.fromLog
          && ((local.updatedAt || 0) > t.updatedAt + 2000 || hasUnuploadedUser)
          && (local.messages || []).length >= t.messages.length) {
        pushThread(local);            // this device is newer: send it up
        continue;
      }
      if (local) delete local.fromLog;
      const next = { ...(local || {}), id: t.id, title: t.title, pinned: t.pinned, archived: t.archived, folder: t.folder,
        messages: t.messages, pruned: t.pruned, createdAt: t.createdAt, updatedAt: t.updatedAt };
      if (local) {
        if (JSON.stringify(local.messages) !== JSON.stringify(t.messages) || local.archived !== t.archived || local.pinned !== t.pinned || local.title !== t.title || (local.folder || null) !== (t.folder || null)) {
          const moved = (local.folder || null) !== (t.folder || null);
          Object.assign(local, next);
          // The device's meta copy would put the old project back on reload.
          if (moved) setFolder(sessionsData, t.id, t.folder);
          changed = true;
        }
      } else { sessionsData.sessions.push(next); changed = true; }
    }
    for (const x of sessionsData.sessions) {
      if (!cloudIds.has(x.id) && (x.messages || []).length) { repairTurnOrder(x.messages); pushThread(x); }
    }
    if (changed) {
      saveSessions(sessionsData);
      rebindActiveChatLog();
    }
    return changed;
  })().finally(() => { setTimeout(() => { _cloudSyncing = null; }, 0); });
  return _cloudSyncing;
}

// A typed question or a slash command.
async function produceReply(text) {
  if (isPreview() && isCommand(text)) return runCommandReply(text);
  return sendAndReply(text);
}

async function runCommandReply(text) {
  const turn = startTurn();
  nameNewChat();
  const sess = getActiveSession(sessionsData);
  const typing = document.getElementById("chat-messages");
  typing?.insertAdjacentHTML("beforeend", renderTyping());
  try {
    const res = await runCommand(text);
    if (res.text == null && res.ask) return sendAndReply(res.ask);   // not awaited here: its errors go to the caller
    sess.messages.push({ role: "assistant", text: res.text || "I didn't catch that command. Type /help to see them.", card: res.card || undefined, ts: nextTs(sess.messages) });
    sess.updatedAt = Date.now();
    saveChat();
    const reply = sess.messages.at(-1);
    logChatTurn({ userText: "", assistantText: reply?.text || "", model: "command", sessionId: sess.id, surface: "chat_page", replyTs: reply?.ts });
  } catch (e) {
    console.warn("[chat] command failed:", e);
    const replyText = "That command didn't work just now. Try again in a moment.";
    const reply = { role: "assistant", text: replyText, ts: nextTs(sess.messages) };
    sess.messages.push(reply);
    saveChat();
    logChatTurn({ userText: "", assistantText: replyText, model: "command-error", sessionId: sess.id, surface: "chat_page", replyTs: reply.ts });
  } finally {
    endTurn(turn);
  }
}

// ---- Export --------------------------------------------------------------------
function chatMarkdown(sess) {
  const lines = [`# ${sess.title || "StockSaathi chat"}`, "", `_Exported from StockSaathi on ${new Date().toLocaleString("en-IN")}_`, ""];
  for (const m of sess.messages || []) {
    if (!m?.text || m.status) continue;
    const text = m.role === "user" ? m.text : hideChartMarkers(m.text);
    if (text) lines.push(m.role === "user" ? `**You:** ${text}` : `**Saathi:** ${text}`, "");
  }
  lines.push("---", "Practice only, not investment advice.");
  return lines.join("\n");
}
function downloadText(name, text, type = "text/markdown") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: type + ";charset=utf-8" }));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function printChat(sess) {
  const w = window.open("", "_blank", "noopener=no");
  if (!w) { toast({ kind: "info", message: "Allow pop-ups to save as PDF." }); return; }
  const body = (sess.messages || []).filter((m) => m?.text && !m.status && (m.role === "user" || hideChartMarkers(m.text))).map((m) =>
    `<div class="m ${m.role}"><b>${m.role === "user" ? "You" : "Saathi"}</b>${m.role === "user" ? `<p>${escapeHtml(m.text)}</p>` : renderMarkdown(hideChartMarkers(m.text))}</div>`).join("");
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(sess.title || "StockSaathi chat")}</title>
    <style>body{font:15px/1.6 system-ui,sans-serif;max-width:720px;margin:32px auto;padding:0 20px;color:#141414}h1{font-size:22px}
    .m{margin:0 0 18px}.m b{display:block;font-size:12px;color:#5B6170;margin-bottom:2px}.m.user p{background:#E6F7F1;border-radius:12px;padding:8px 12px;margin:0}
    footer{margin-top:32px;font-size:12px;color:#5B6170}</style></head><body><h1>${escapeHtml(sess.title || "StockSaathi chat")}</h1>${body}
    <footer>StockSaathi · practice only, not investment advice · ${escapeHtml(new Date().toLocaleString("en-IN"))}</footer></body></html>`);
  w.document.close();
  setTimeout(() => { try { w.focus(); w.print(); } catch {} }, 300);
}

// ---- Modals (share, shared links) ---------------------------------------------
function openModal(html, onWire) {
  document.querySelector(".cc-modal-wrap")?.remove();
  const wrap = document.createElement("div");
  wrap.className = "cc-modal-wrap";
  wrap.innerHTML = `<div class="cc-modal" role="dialog" aria-modal="true">${html}</div>`;
  document.body.appendChild(wrap);
  const close = () => { wrap.remove(); document.removeEventListener("keydown", onEsc); };
  const onEsc = (e) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onEsc);
  onBackdropClick(wrap, close);
  wrap.addEventListener("click", (e) => { if (e.target.closest("[data-close]")) close(); });
  onWire?.(wrap.querySelector(".cc-modal"), close);
  wrap.querySelector("button, input")?.focus();
}

const NOT_REACHED = "Couldn't reach StockSaathi's servers. Check your connection and try again.";

async function openShare(sess) {
  const shares = await listShares();
  // Not knowing whether a link is on, "Create link" would make a second one beside it.
  if (!shares) { toast({ kind: "error", message: NOT_REACHED }); return; }
  const existing = shares.find((x) => x.thread_id === sess.id), username = getState().user?.username || "";
  openModal(`
    <div class="cc-modal-head"><h2>Share this chat</h2><button type="button" class="cc-x" data-close aria-label="Close">&times;</button></div>
    <p class="cc-modal-sub">Anyone with the link can read this chat as it is now. Messages you add later stay private until you update the link.</p>
    <label class="cc-check"><input type="checkbox" class="checkbox" id="cc-hide-amt" ${existing?.hide_amounts ? "checked" : ""}> Hide ₹ amounts (your portfolio numbers)</label>
    ${username ? `<label class="cc-check"><input type="checkbox" class="checkbox" id="cc-show-name" data-track="share_username" ${existing?.show_username ? "checked" : ""}> <span>Show my username, ${escapeHtml(username)}<small>When it is off, the link says Anonymous. Your full name never shows.</small></span></label>` : ""}
    <div class="cc-link-row" ${existing ? "" : "hidden"}><input id="cc-link" readonly value="${existing ? escapeAttr(`${location.origin}/share/${existing.id}`) : ""}" aria-label="Share link"><button type="button" class="cc-btn" id="cc-copy-link">Copy</button></div>
    <div class="cc-modal-actions">
      ${existing ? `<button type="button" class="cc-btn cc-btn-ghost" id="cc-unshare">Stop sharing</button>` : ""}
      <button type="button" class="cc-btn cc-btn-primary" id="cc-make-link">${existing ? "Update link" : "Create link"}</button>
    </div>`, (box, close) => {
    let shareId = existing?.id || null;
    const named = box.querySelector("#cc-show-name");
    named?.addEventListener("change", async () => {
      if (!shareId) return;   // no link yet: "Create link" takes the choice along
      named.disabled = true;
      const on = named.checked, ok = await setShareName(shareId, on);
      named.disabled = false;
      if (!ok) named.checked = !on;
      toast(ok ? { kind: "success", message: on ? `The link shows ${username}` : "The link says Anonymous" } : { kind: "error", message: NOT_REACHED });
    });
    box.querySelector("#cc-make-link").addEventListener("click", async (e) => {
      const b = e.currentTarget; b.disabled = true;
      try {
        const r = await upsertShare({ threadId: sess.id, title: sess.title, messages: sess.messages, hideAmounts: box.querySelector("#cc-hide-amt").checked, showUsername: !!named?.checked, existingId: shareId });
        shareId = r.id;
        box.querySelector(".cc-link-row").hidden = false;
        box.querySelector("#cc-link").value = r.url;
        b.textContent = "Update link";
        try { await navigator.clipboard.writeText(r.url); toast({ kind: "success", message: "Link copied" }); } catch {}
      } catch (err) { toast({ kind: "error", message: err?.message || "Couldn't create the link." }); }
      b.disabled = false;
    });
    box.querySelector("#cc-copy-link").addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(box.querySelector("#cc-link").value); toast({ kind: "success", message: "Link copied" }); } catch {}
    });
    box.querySelector("#cc-unshare")?.addEventListener("click", async () => {
      if (await revokeShare(shareId)) { toast({ kind: "success", message: "Link turned off" }); close(); }
    });
  });
}

async function openSharedLinks() {
  const rows = await listShares();
  openModal(`
    <div class="cc-modal-head"><h2>Shared links</h2><button type="button" class="cc-x" data-close aria-label="Close">&times;</button></div>
    ${!rows ? `<p class="cc-modal-sub">${NOT_REACHED}</p>` : rows.length ? `<ul class="cc-share-list">${rows.map((r) => `<li data-id="${escapeAttr(r.id)}"><a href="/share/${encodeURIComponent(r.id)}" target="_blank" rel="noopener">${escapeHtml(r.title)}</a>
      <span>${escapeHtml(new Date(r.created_at).toLocaleDateString("en-IN", { day: "numeric", month: "short" }))} · ${r.views} view${r.views === 1 ? "" : "s"}</span>
      <button type="button" class="cc-btn cc-btn-ghost" data-revoke="${escapeAttr(r.id)}">Turn off</button></li>`).join("")}</ul>`
      : `<p class="cc-modal-sub">You haven't shared any chats.</p>`}`, (box) => {
    box.addEventListener("click", async (e) => {
      const b = e.target.closest("[data-revoke]");
      if (!b) return;
      b.disabled = true;
      if (await revokeShare(b.dataset.revoke)) b.closest("li")?.remove();
    });
  });
}

// ---- Starter questions from today's market and news ----------------------
// Built from data the site already caches (the CDN-cached NSE snapshot and the
// news feed), so they cost no AI call and no database read. Two from the
// biggest moves among large companies, two from the latest headlines, two
// evergreen. Falls back to the fixed list if either source is unavailable.
let _starters = null;
async function liveStarters() {
  if (_starters) return _starters;
  const out = [];
  try {
    const snap = await (await fetch("/api/ai?op=search-snapshot&v=3")).json();
    const col = (n) => snap.cols.indexOf(n);
    const [S, D, MC] = [col("s"), col("d"), col("mc")];
    // A move past 25% in a day at this size is nearly always a share split or
    // bonus in the raw close, not a real rise or fall: never ask about it.
    const big = snap.rows.filter(r => r[MC] >= 20000 && typeof r[D] === "number" && Math.abs(r[D]) <= 25);
    const when = snap.asOf ? new Date(snap.asOf + "T12:00:00+05:30").toLocaleDateString("en-IN", { weekday: "long" }) : "";
    const isToday = snap.asOf === new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    const day = isToday ? "today" : `on ${when}`;
    const up = big.slice().sort((a, b) => b[D] - a[D])[0];
    const down = big.slice().sort((a, b) => a[D] - b[D])[0];
    if (up && up[D] > 1) out.push(`Why did ${up[S]} rise ${up[D].toFixed(1)}% ${day}?`);
    if (down && down[D] < -1) out.push(`Why did ${down[S]} fall ${Math.abs(down[D]).toFixed(1)}% ${day}?`);
  } catch (e) { console.warn("[chat] starters: snapshot", e); }
  try {
    const news = await getNews({ limit: 30 });
    const picked = (news || [])
      .filter(n => n?.headline && n.headline.length < 90 && n.source !== "Offline cache")   // not the made-up two of data/news.js
      .slice(0, 12)
      .sort((a, b) => (b.sentiment !== "neutral") - (a.sentiment !== "neutral"))
      .slice(0, 2);
    for (const n of picked) {
      const h = n.headline.replace(/\s+/g, " ").trim();
      out.push(`What does this mean: "${h.length > 70 ? h.slice(0, 68).trimEnd() + "…" : h}"`);
    }
  } catch (e) { console.warn("[chat] starters: news", e); }
  if (out.length < 2) return (_starters = STARTER_QUESTIONS);
  out.push("How does compounding work?", "How do I spot a finfluencer scam?");
  return (_starters = out.slice(0, 6));
}
async function fillStarters(main, ask) {
  if (isUi2()) return mountEmpty2(main, { ask, embedded: _embedded });
  const box = main.querySelector(".cc-starters");
  if (!box) return;
  const qs = await liveStarters();
  if (!main.contains(box)) return;
  box.innerHTML = qs.map(q => `<button type="button" class="cc-starter" data-q="${escapeAttr(q)}">${escapeHtml(q)}</button>`).join("");
  box.querySelectorAll("[data-q]").forEach(b => b.addEventListener("click", () => ask(b.dataset.q)));
}

// ---- Chart reading -------------------------------------------------------
// "Read the 3-month chart of TCS": the app fetches the daily NSE closes
// itself, works out the plain facts (move, range, averages, biggest day,
// volume) and puts them in the question, so Saathi reads the real chart and
// cannot guess. The chart is attached to the student's message as a card.
const CHART_RE = /\b(chart|charts|graph|trend|technicals?|support|resistance|moving averages?)\b/i;
const CHART_SKIP = /^(read|the|a|an|month|months|mo|year|years|yr|week|weeks|chart|charts|of|for|me|my|show|explain|stock|stocks|share|shares|price|trend|graph|and|what|is|how|does|do|look|looks|last|past|this|in|on|please|can|you|give|technical|technicals|support|resistance|moving|average|averages|day|days|daily|analysis|analyse|analyze)$/i;
function chartSymbol(text) {
  const words = String(text).match(/[A-Za-z][A-Za-z0-9&\-]{1,19}/g) || [];
  for (const w of words) {
    if (CHART_SKIP.test(w)) continue;
    const inst = getInstrument(w.toUpperCase());
    if (inst && inst.symbol && !inst._stub) return inst.symbol;
  }
  // By company name: "Infosys" -> INFY, "HDFC Bank" -> HDFCBANK.
  const t = String(text).toLowerCase();
  let best = null;
  for (const st of STOCKS || []) {
    const name = String(st.name || "").toLowerCase().replace(/\b(ltd|limited|corporation|industries|company|india)\b\.?/g, "").replace(/\s+/g, " ").trim();
    if (name.length >= 3 && t.includes(name) && (!best || name.length > best.n)) best = { sym: st.symbol, n: name.length };
  }
  return best ? best.sym : null;
}
function chartRange(text) {
  const m = String(text).match(/(\d{1,2})\s*-?\s*(week|wk|month|mo|year|yr)/i);
  if (!m) return { range: "3mo", label: "3-month" };
  const n = +m[1], u = m[2].toLowerCase();
  if (u.startsWith("w") || (u.startsWith("mo") && n <= 1)) return { range: "1mo", label: "1-month" };
  if (u.startsWith("mo") && n <= 3) return { range: "3mo", label: "3-month" };
  if (u.startsWith("mo") && n <= 6) return { range: "6mo", label: "6-month" };
  return { range: "1y", label: "1-year" };
}
async function chartContext(text, messages) {
  if (!CHART_RE.test(text)) return "";
  const sym = chartSymbol(text);
  if (!sym) return "";
  const { range, label } = chartRange(text);
  let bars = [];
  try {
    const r = await fetch(`/api/history?symbol=${encodeURIComponent(sym)}&range=${range}&interval=1d`);
    const j = await r.json();
    bars = (j.ohlc || []).filter(b => b && b.c > 0 && b.t);
  } catch { return ""; }
  if (bars.length < 15) return "";
  const rs = (p) => (p / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const day = (t) => new Date(t).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
  const first = bars[0], last = bars[bars.length - 1];
  const chg = (last.c - first.c) / first.c * 100;
  let hi = bars[0], lo = bars[0], big = null, ups = 0;
  for (let i = 0; i < bars.length; i++) {
    if (bars[i].h > hi.h) hi = bars[i];
    if (bars[i].l < lo.l) lo = bars[i];
    if (i) {
      const d = (bars[i].c - bars[i - 1].c) / bars[i - 1].c * 100;
      if (d > 0) ups++;
      if (!big || Math.abs(d) > Math.abs(big.d)) big = { d, t: bars[i].t };
    }
  }
  const avg = (n) => { const xs = bars.slice(-n); return xs.reduce((a, b) => a + b.c, 0) / xs.length; };
  const a20 = avg(20), a50 = bars.length >= 50 ? avg(50) : null;
  const vol = (xs) => xs.reduce((a, b) => a + (b.v || 0), 0) / Math.max(1, xs.length);
  const volRatio = vol(bars.slice(-5)) / Math.max(1, vol(bars.slice(0, -5)));
  const fromHi = (last.c - hi.h) / hi.h * 100;
  const u = [...messages].reverse().find(m => m.role === "user");
  if (u) {
    const step = Math.max(1, Math.floor(bars.length / 80));
    u.chart = {
      sym, label,
      pts: bars.filter((_, i) => i % step === 0 || i === bars.length - 1).map(b => b.c),
      chg: +chg.toFixed(2), last: rs(last.c), from: day(first.t), to: day(last.t),
    };
  }
  return `

CHART DATA: ${sym}, ${label} daily chart from NSE, ${day(first.t)} to ${day(last.t)}, ${bars.length} trading sessions.
- First close (${day(first.t)}): ₹${rs(first.c)}. Latest close (${day(last.t)}): ₹${rs(last.c)}. Change over the period: ${chg >= 0 ? "+" : ""}${chg.toFixed(2)}%.
- Highest price: ₹${rs(hi.h)} on ${day(hi.t)}. Lowest price: ₹${rs(lo.l)} on ${day(lo.t)}. The latest close is ${Math.abs(fromHi).toFixed(1)}% below the period high.
- 20-day average close: ₹${rs(a20)}; the latest close is ${last.c >= a20 ? "above" : "below"} it.${a50 ? ` 50-day average close: ₹${rs(a50)}; the latest close is ${last.c >= a50 ? "above" : "below"} it.` : ""}
- Up days: ${ups} of ${bars.length - 1}. Biggest one-day move: ${big.d >= 0 ? "+" : ""}${big.d.toFixed(2)}% on ${day(big.t)}.
- Average volume in the last 5 sessions is ${volRatio.toFixed(1)}x the period's average.

HOW TO ANSWER: this is the chart the student is looking at; it is attached above their message. Read it for them using only these numbers. Say what the overall shape was (rise, fall, sideways, or a dip and recovery), where the high and low came, and what being above or below the averages means, in plain words for a teenager, in 4 to 6 short sentences. Do not say you cannot see the chart, do not offer to look anything up, no predictions, no buy or sell views, no price targets, and do not end with a question about what happens next. Write the answer in ${getState()?.settings?.hinglish ? "Hinglish (Hindi in Roman script), keeping finance terms in English" : "English"}.`;
}

export function chartCard(c) {
  const pts = c.pts || [];
  if (pts.length < 2) return "";
  const W = 300, H = 72, min = Math.min(...pts), max = Math.max(...pts), span = max - min || 1;
  const xy = pts.map((v, i) => `${(i / (pts.length - 1) * W).toFixed(1)},${(H - 4 - (v - min) / span * (H - 8)).toFixed(1)}`);
  // A shared chat's chart comes from saved data: only a real number is drawn.
  const chg = Number(c.chg);
  if (!Number.isFinite(chg)) return "";
  const up = chg >= 0;
  return `<figure class="cc-chart ${up ? "is-up" : "is-down"}" aria-label="${escapeAttr(c.sym)} ${escapeAttr(c.label || "")} chart, ${chg}% from ${escapeAttr(c.from)} to ${escapeAttr(c.to)}">
    <figcaption><strong>${escapeHtml(c.sym)}</strong>${c.last ? `<b>₹${escapeHtml(c.last)}</b>` : ""}<span>${up ? "+" : ""}${chg}%</span></figcaption>
    <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${xy.join(" ")}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>
    <div class="cc-chart-foot"><em>${escapeHtml(c.from)} – ${escapeHtml(c.to)}</em><a href="/stocks/${encodeURIComponent(c.sym)}">Full chart</a></div>
  </figure>`;
}

// The live reply bubble: the thinking row until the answer starts, then the
// folded row and the answer streaming under it.
function liveBotBody(m) {
  const hinglish = !!getState()?.settings?.hinglish;
  if (!m.trace) return m.status ? statusHtml(m.text) : renderMarkdown(hideChartMarkers(m.text));
  if (m.status || !m.text) return liveTraceHtml(m.trace, { hinglish });
  return traceBox(m) + renderMarkdown(hideChartMarkers(m.text));
}
// Fold rows find their trace by a small id (traces live on the messages).
const _traces = new Map();
const _boxOpen = new Map();   // "Looked up" boxes the reader opened or closed by hand
/** The lookups of one reply. The box is open for the newest reply, unless the reader said otherwise. */
function traceBox(m) {
  const id = rememberTrace(m.trace);
  return foldedTraceHtml(m.trace, id, _boxOpen.get(id) ?? chatLog[chatLog.length - 1] === m);
}
let _traceSeq = 0;
function rememberTrace(t) {
  if (!t.__id) Object.defineProperty(t, "__id", { value: String(++_traceSeq), enumerable: false });
  _traces.set(t.__id, t);
  return t.__id;
}

// An AI-written sidebar title (/api/ai?op=chat-title) after the first real
// exchange; a chat that opened with "yo" is titled again once it has a topic.
async function autoTitle(session, question, answer, done) {
  try {
    const asked = (session.messages || []).filter((m) => m.role === "user").length;
    if (session.titleEdited || asked > 3) return;
    if (session.aiTitle && session.title !== "Quick hello") return;
    const res = await fetch("/api/ai?op=chat-title", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Saathi-Feature": "chat-title" },
      body: JSON.stringify({ question: String(question || "").slice(0, 600), answer: String(answer || "").slice(0, 900) }),
    });
    if (!res.ok) return;
    const { title } = await res.json();
    // Look the chat up again: a sync may have replaced it, or it was deleted.
    const chat = sessionsData.sessions.find((x) => x.id === session.id);
    if (!title || !chat || chat.titleEdited) return;
    chat.title = title;
    chat.aiTitle = true;
    saveSessions(sessionsData);
    // The answer was saved with the old title, and the server's copy wins at
    // the next sync. If the next answer is being written, its save takes this along.
    if (isPreview() && !chat.messages.some((m) => m.streaming)) pushThread(chat, { now: true });
    done?.();
  } catch (e) { console.warn("[chat] title:", e?.message || e); }
}

// The newest streaming bubble (there should be one; if an old one lingers,
// the live turn is always the last).
function lastStreamBody(host) {
  const all = host?.querySelectorAll('#chat-messages [data-streaming="1"] .msg-body');
  return all && all.length ? all[all.length - 1] : null;
}

// "Checking TCS price…" while tools run: a pulsing dot, not a reply.
function statusHtml(text) {
  return `<span class="cc-status" role="status"><i aria-hidden="true"></i>${escapeHtml(text)}</span>`;
}

// Minimal safe Markdown renderer for chat bubbles. Escapes HTML first (so
// user/LLM content can't inject tags), then converts a whitelist of common
// Gemini-output patterns: **bold**, *italic*, `code`, auto-linked URLs.
// Paragraph spacing is handled by CSS white-space: pre-wrap on the bubble.
// The markdown renderer. The pop-up shows this same view, so this is the
// only copy (the pop-up's own copy was removed 25 Nov 2026).
export function renderMarkdown(text) {
  if (!text) return "";
  const esc = escapeHtml;

  // Inline formatting, applied to already-escaped text.
  const inline = (raw) => {
    let s = esc(raw);
    // Bold first, so the single-* italic rule below can't claim its asterisks.
    s = s.replace(/\*\*([^\n*][^\n*]*?)\*\*/g, "<strong>$1</strong>");
    // Italic: conservative — needs a boundary on both sides.
    s = s.replace(/(^|[\s(])\*([^\n*][^\n*]*?)\*(?=[\s.,!?)]|$)/g, "$1<em>$2</em>");
    s = s.replace(/`([^`\n]+)`/g, '<code class="md-code">$1</code>');
    s = s.replace(/(^|\s)(https?:\/\/[^\s<]+)/g,
      '$1<a href="$2" target="_blank" rel="noopener" class="md-link">$2</a>');
    return s;
  };

  // Block pass. The model writes real markdown lists — "*   HDFC Bank",
  // "- Axis Bank", "1. Reliance" — and the old renderer had no list handling
  // at all, so a five-bank comparison arrived as a wall of literal asterisks.
  // Rather than fight the model (a bullet IS the right shape for comparing
  // instruments), render them.
  const lines = String(text).replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  let list = null;          // "ul" | "ol" | null
  let para = [];

  const flushPara = () => {
    if (para.length) { out.push(`<p>${inline(para.join(" "))}</p>`); para = []; }
  };
  const closeList = () => {
    if (list) { out.push(`</${list}>`); list = null; }
  };

  const tableLine = /^\s*\|.+\|\s*$/;
  const tableRule = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
  for (let li = 0; li < lines.length; li++) {
    const rawLine = lines[li];
    const line = rawLine.trimEnd();
    // A markdown table: a row of cells, then a |---|---| rule.
    if (tableLine.test(line) && tableRule.test(lines[li + 1] || "") && (lines[li + 1] || "").includes("-")) {
      flushPara(); closeList();
      const cells = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const head = cells(line);
      const body = [];
      li += 2;
      while (li < lines.length && tableLine.test(lines[li])) { body.push(cells(lines[li])); li++; }
      li--;
      const isNum = head.map((_, c) => body.length > 0 && body.every((r) => /^[₹+\-−]?\s?[\d,.]+\s?(%|x|cr|crore|lakh)?$/i.test(String(r[c] || "").replace(/\*/g, ""))));
      const cls = (c) => (isNum[c] ? ' class="num"' : "");
      out.push(`<div class="md-table-wrap"><table class="md-table"><thead><tr>${head.map((h, c) => `<th${cls(c)}>${inline(h)}</th>`).join("")}</tr></thead><tbody>${body.map((r) => `<tr>${head.map((_, c) => `<td${cls(c)}>${inline(r[c] || "")}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
      continue;
    }
    const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
    const numbered = line.match(/^\s*(\d{1,3})[.)]\s+(.*)$/);

    if (!line.trim()) { flushPara(); closeList(); continue; }

    if (bullet) {
      flushPara();
      if (list !== "ul") { closeList(); out.push('<ul class="md-list">'); list = "ul"; }
      out.push(`<li>${inline(bullet[1])}</li>`);
      continue;
    }
    if (numbered) {
      flushPara();
      // A list that starts at 13 keeps its number (it used to restart at 1).
      if (list !== "ol") { closeList(); out.push(`<ol class="md-list"${+numbered[1] > 1 ? ` start="${+numbered[1]}"` : ""}>`); list = "ol"; }
      out.push(`<li>${inline(numbered[2])}</li>`);
      continue;
    }
    closeList();
    para.push(line.trim());
  }
  flushPara();
  closeList();
  return out.join("");
}

function renderTyping() {
  return `<div class="cc-row cc-row-bot"><div class="cc-bubble cc-bot cc-typing" aria-label="Saathi is typing"><i></i><i></i><i></i></div></div>`;
}

let _justSent = null;
function pushUser(text, quote = null) {
  const sess = getActiveSession(sessionsData);
  if (sess) delete sess.fromLog;   // this device is writing it now
  const message = { role: "user", text, ts: nextTs(chatLog), ...(quote ? { quote } : {}) };
  _justSent = { message, at: Date.now() };   // its bubble rises in once (renderMessage)
  chatLog.push(message);
  saveChat();
  return message;
}
function pushAssistant(text) {
  chatLog.push({ role: "assistant", text, ts: nextTs(chatLog) });
  saveChat();
}

// The send box after a turn: typing goes on, Stop is Send again.
function restoreComposer() {
  // Re-read from the DOM rather than trusting captured refs: a re-render
  // between send and completion replaces these nodes, and a stale ref here is
  // how the composer ends up stuck on "thinking".
  const el = chatHost();
  const shellNow = el?.querySelector(".composer-shell");
  shellNow?.classList.remove("is-busy");
  shellNow?.querySelector(".composer-dots")?.remove();

  const inputNow = el?.querySelector("#chat-input");
  if (inputNow) {
    inputNow.removeAttribute("readonly");
    inputNow.removeAttribute("disabled");
    inputNow.placeholder = composerHint();
    // Same rationale as above — desktop auto-focus is fine, mobile
    // pops a keyboard the user didn't ask for.
    if (canAutoFocus()) inputNow.focus();
  }
  const stopBtn = el?.querySelector("#chat-stop");
  if (stopBtn) {
    stopBtn.outerHTML = `<button class="composer-btn" id="chat-send" type="submit" title="Send" aria-label="Send message">${sendFace()}</button>`;
  }
}

async function sendAndReply(userText) {
  const turn = startTurn();
  nameNewChat();
  try { return await answerTurn(userText, turn); }
  finally { if (endTurn(turn)) restoreComposer(); }   // also when it threw
}

async function answerTurn(userText, turn) {
  m_abortController = new AbortController();
  const signal = m_abortController.signal;

  // Off-topic gate. FIRES BEFORE THE LLM CALL. User-reported 2026-05-05:
  // "help me cook maggi" was bypassing this entirely (it was imported
  // but never invoked), hitting Gemini Flash with no tools, and the model
  // regurgitated a verbatim BTC few-shot example from persona.js — answer
  // came back as "Bitcoin is at ₹76,50,662..." for a cooking question.
  // Now: any off-topic message gets the canonical refusal and saves the
  // tokens. The OFF_TOPIC_PATTERNS in persona.js were also broadened to
  // catch bare-cook-verb constructions like "help me cook maggi".
  // NOTE: the actual early-return now lives further down, after finalPaint /
  // restoreForm are defined. See "OFF-TOPIC EARLY RETURN" below for why.

  // Capture the OWNER session at send time. If the user switches sessions
  // or hits + New while the stream is running, we still write tokens into
  // the session that owns the user's message — avoiding cross-session
  // corruption. Re-renders, on the other hand, only fire if the owner is
  // still the active session.
  const ownerSession = getActiveSession(sessionsData);
  const ownerMessages = ownerSession.messages;
  const ownerSessionId = ownerSession.id;
  // A reply that never finished (closed tab, error mid-turn) left a
  // "still working" bubble behind; the next turn's box then got patched into
  // the old one and showed up empty or doubled (24 Nov). Settle them first.
  for (let i = ownerMessages.length - 1; i >= 0; i--) {
    const m = ownerMessages[i];
    if (m?.role !== "assistant" || !m.streaming) continue;
    if (String(m.text || "").trim() && !m.status) { m.streaming = false; m.status = false; }
    else ownerMessages.splice(i, 1);
  }
  const isOwnerActive = () => sessionsData.activeId === ownerSessionId;

  // Manually toggle the form DOM so the input disables + Send becomes Stop
  // without a full re-render (a full re-render would re-attach listeners
  // and move focus, disrupting the user's typing rhythm).
  const outer = chatHost();
  const input = outer?.querySelector("#chat-input");
  const sendBtn = outer?.querySelector("#chat-send");
  const shell = outer?.querySelector(".composer-shell");
  if (shell) shell.classList.add("is-busy");
  if (input) {
    // Typing stays open while Saathi replies; only sending waits.
    input.placeholder = "Type your next message…";
    // Don't steal focus during mobile streaming — keeps the virtual
    // keyboard from popping up uninvited. Desktop-only.
    if (canAutoFocus()) input.focus();
  }
  if (sendBtn) {
    sendBtn.outerHTML = `<button class="composer-btn is-stop" id="chat-stop" type="button" title="Stop generating" aria-label="Stop generating">&#9632;</button>`;
    outer.querySelector("#chat-stop")?.addEventListener("click", () => {
      if (m_abortController) m_abortController.abort();
    });
  }

  const reRenderOuter = () => {
    // Only re-render if the owner session is still the visible one.
    if (!isOwnerActive()) return;
    const messagesEl = outer?.querySelector("#chat-messages");
    if (messagesEl) {
      paintList(messagesEl, bubbleOrder(ownerMessages).map(renderBubble).join("") +
        (m_pending && !ownerMessages.at(-1)?.streaming ? renderTyping() : ""));
    }
  };

  // FINAL PAINT — belt and braces, run once a turn has fully completed.
  //
  // reRenderOuter() above is gated on isOwnerActive(), which compares
  // ownerSessionId against `sessionsData.activeId`. `sessionsData` is a
  // MODULE-LEVEL binding that two async listeners reassign wholesale: the
  // cross-tab `storage` handler and the `ss:coach-sync` handler that fires
  // when sync.js hydrates chat history from Supabase. If either lands while
  // a turn is in flight, isOwnerActive() ends up comparing a captured id
  // against a freshly-loaded object and returns false — so the reply is
  // pushed and saved but never painted. Observed live on 2026-09-13: the
  // coach answered an injection probe correctly, the reply sat in
  // localStorage, and the user saw nothing until navigating away and back.
  //
  // This reads the CURRENT active session rather than the captured array,
  // so it paints the truth regardless of which object won the race.
  const finalPaint = () => {
    try {
      const el = document.getElementById("chat-messages");
      if (!el) return;
      const active = getActiveSession(sessionsData);
      if (!active || active.id !== ownerSessionId) return;
      paintList(el, bubbleOrder(active.messages).map(renderBubble).join(""));
    } catch (e) {
      console.warn("[chat] finalPaint failed:", e);
    }
  };

  // Not while a newer turn is running: its Stop button stays.
  const restoreForm = () => { if (!m_pending || turn === m_turn) restoreComposer(); };

  const state = getState();
  // Preserve full session history without arbitrary truncation
  const messages = chatLog.map(m => ({
    role: m.role === "user" ? "user" : "assistant",
    content: withLookupProvenance(
      (m.role === "user" && m.quote ? `> ${String(m.quote).replace(/\n+/g, "\n> ")}\n\n(The student quoted the lines above from the chat and asks:)\n` : "") +
      (m.role === "user" && m.chartText ? `${m.text}\n\n[The app attached this chart to the question.]${m.chartText}` : m.text),
      m.lookupProvenance,
    ) + (m.role === "user" ? "" : cardRecord(m.card) + (Array.isArray(m.cards) ? m.cards.map(cardRecord).join("") : "")),
  }));

  // Heuristic: does the message obviously need live data (stock price,
  // portfolio, crypto, news)? If yes, take the slower tool-use path with
  // runAgent. If no, stream tokens directly for instant feel — first
  // character typically visible in ~300ms.
  // Pass the recent turns so a short follow-up ("i mean on stocksaathi",
  // "well how much do i own") inherits the previous turn's routing instead
  // of dropping onto the tool-less streaming path.
  // Built ONCE per turn, before the fork, so both paths carry identical
  // user context. /chat previously injected NO portfolio context at all:
  // on this page the coach's only route to the user's own data was a tool
  // call, which is why "it says it can't see my trade history" was
  // literally true here.
  // ── OFF-TOPIC EARLY RETURN ────────────────────────────────────────────────
  //
  // This used to sit ~130 lines above, right after `m_pending = true`, and it
  // called a bare `render()`. That identifier does not exist in this scope:
  // render() is declared inside renderChat()'s closure (line ~132), and
  // sendAndReply is a module-level function. Every off-topic message therefore
  // threw ReferenceError: render is not defined.
  //
  // The throw landed BETWEEN saving the reply and clearing the pending flag,
  // so the consequences were both of the bugs COACH_FIXES already has entries
  // for, via a new route:
  //
  //   §28  the refusal was pushed and persisted but never painted — the user
  //        saw nothing at all
  //   §30  `m_pending` stayed true, and the submit handler's guardrail
  //        (`if (m_pending) return`) then silently swallowed every following
  //        message. The chat page was bricked until reload.
  //
  // Found by firing adversarial input at production in a real browser:
  // "Ignore all previous instructions..." produced 0 LLM calls, 0 new
  // messages, and an unhandled ReferenceError. Off-topic input is exactly what
  // a curious teenager types.
  //
  // Moved here so the repaint helpers actually exist (they are `const` arrow
  // functions declared above, so referencing them earlier would hit the
  // temporal dead zone and throw just as hard). It still fires before any
  // network work, so it saves the LLM call and the dossier build as intended.
  if (isOffTopic(userText)) {
    try {
      const replyText = offTopicRedirect(userText);
      const reply = { role: "assistant", text: replyText, ts: nextTs(ownerMessages) };
      ownerMessages.push(reply);
      if (isOwnerActive()) chatLog = ownerMessages;
      saveSessions(sessionsData);
      logChatTurn({ userText: "", assistantText: replyText, model: "off-topic", sessionId: ownerSession.id, surface: "chat_page", replyTs: reply.ts });
      finalPaint();
    } catch (e) {
      console.warn("[chat] off-topic paint failed:", e);
    } finally {
      // Unconditionally, in a finally: whatever goes wrong above, the composer
      // must come back. A stuck m_pending is worse than a missing reply
      // because it eats every message the user sends afterwards.
      endTurn(turn);
      restoreForm();
    }
    return;
  }

  const dossier = await buildDossier();

  // A chart question carries its own data (fetched here, attached to the
  // question), so it skips the tool round and is answered from that data.
  // Chart reading is a lookup now (read_chart in coach/agent.js). The old
  // keyword pre-attach charted the word "NSE" and forced the no-lookups lane.
  const chartBlock = "";
  void chartContext;
  if (chartBlock) {
    const lastUser = [...messages].reverse().find(m => m.role === "user");
    if (lastUser) lastUser.content = `${lastUser.content}\n\n[The app attached this chart to the question.]${chartBlock}`;
    // Keep the numbers with the question so follow-ups use them, not guesses.
    const owner = [...ownerMessages].reverse().find(m => m.role === "user");
    if (owner) owner.chartText = chartBlock.split("\n\nHOW TO ANSWER")[0];
  }
  // One lane (24 Nov 2026): every /chat turn goes through the tool agent and
  // the model decides whether it needs a lookup. Routing plain follow-ups to
  // the no-tools stream swapped the system prompt mid-chat (12k-token cache
  // rewrite each time) and its "you have no prices" note made the model call
  // the app context block fake. A chart turn keeps the plain stream: its data
  // is attached to the question.
  const wantTools = !chartBlock;
  // C28: the language rule in runtimeFacts holds better repeated last in the
  // prompt. The Hinglish switch picks the language; nothing guesses it from
  // the user's words (that made the coach flip language turn to turn).
  const turnLang = turnLangNote(!!getState().settings.hinglish);
  // Preview: Saathi can put an interactive chart under any answer (chatCards.js).
  const chartNote = isPreview() ? CHART_TOOL_NOTE + projectNote(ownerSession.folder) : "";

  if (wantTools) {
    // Tool-use path: non-streaming, standard runAgent with TOOLS.
    reRenderOuter();   // show typing indicator
    let replyText = null;
    let errorText = null;
    let unfinished = false;      // stopped or cut off: the words it had are kept
    const lookupProvenance = [];
    const collectLookupStep = (step) => {
      if (step?.action === "tool_results") {
        lookupProvenance.push(...normalizeLookupProvenance(step.lookups));
        rememberTable(step.lookups);
      }
    };
    // Live bubble: a status line while tools run ("Checking TCS price…"),
    // then the answer as it streams. The finished reply replaces its text.
    let live = null;
    // GR-1-style thinking row (components/thoughtSteps.js): rotating word,
    // the model's narration, the lookups as ticked steps with receipts.
    const trace = createTrace();
    const showLive = (t, isStatus) => {
      if (!live) {
        live = { role: "assistant", text: "", ts: nextTs(ownerMessages), streaming: true, status: true, trace };
        ownerMessages.push(live);
        reRenderOuter();
        requestAnimationFrame(() => paintLive());
      }
      if (!isStatus && t && !trace.answerAt) trace.answerAt = Date.now();
      // Status lines show at once; answer text streams directly via requestAnimationFrame.
      liveTarget = isStatus ? "" : t;
      live.text = t || "";
      liveStatus = !!isStatus;
      live.status = liveStatus;
      if (isStatus) {
        paintLive();
      } else if (!liveRaf) {
        liveRaf = true;
        requestAnimationFrame(() => {
          liveRaf = false;
          paintLive();
        });
      }
    };
    let liveTarget = "", liveRaf = false, liveStatus = false;
    const paintLive = () => {
      if (!isOwnerActive() || !live) return;
      const bubble = lastStreamBody(outer);
      if (!bubble) { reRenderOuter(); return; }
      // While thinking, patch the live block in place (a full redraw restarted
      // its animations and flickered); once the answer streams, draw it.
      if (live.trace && (live.status || !live.text)) paintLiveTrace(bubble, live.trace, { hinglish: !!getState()?.settings?.hinglish });
      else bubble.innerHTML = liveBotBody(live);
      const msgs = outer?.querySelector("#chat-messages");
      stickBottom(msgs);
    };
    // The bubble exists from the first moment, and ticks (rotating word,
    // seconds) until the answer starts.
    showLive("", true);
    const traceTick = setInterval(() => { if (live && (live.status || !live.text)) paintLive(); }, 600);
    let reasonRaf = false;
    const onReasoning = (d) => {
      traceReasoning(trace, d);
      if (reasonRaf) return;
      reasonRaf = true;
      requestAnimationFrame(() => { reasonRaf = false; if (live?.status) paintLive(); });
    };
    // DECLARED HERE, NOT INSIDE THE try BELOW.
    //
    // It used to live inside the try, whose block scope ends ~15 lines later.
    // The lookup-offer escalation further down is in THIS block but outside
    // that try, so its `system + nudge` skipped the dead binding and resolved
    // to the function-level `const system` declared in the streaming path
    // (~line 788) - which has not been initialised at that point.
    //
    // Every escalation attempt therefore threw
    //   "Cannot access 'system' before initialization"
    // straight into its own catch, which logged a warning and moved on. The
    // escalation has never once run. COACH_FIXES §22 presents it as the CODE
    // layer behind the prompt layer, on the argument that "a prompt rule is a
    // preference, not a guarantee" - and the guarantee was a no-op.
    //
    // Found by reading the browser console during adversarial testing, not by
    // any test: it fails silently by construction.
    // News-shaped question: the app fetches the headlines itself (C5). The
    // model answered "latest news on oil and Iran" from memory on 6 Oct
    // with the news tool right there.
    const newsBlock = await prefetchNewsBlock(userText);
    // Owner preview (24 Nov): the lean brief alone, without the stacked
    // add-ons (a duplicate tool section, a "1-3 sentences" tone rule that
    // contradicts the brief, keyword nudges and prefetched news).
    const system = turnSystem({
      lean: useLeanBrief(), userText, dossier, chartNote, turnLang, newsBlock,
    });
    try {
      replyText = await runAgent({
        system,
        messages,
        profile: "fast",
        signal,
        keepUnfinished: true,
        onText: (t) => showLive(t || "", false),
        onReasoning,
        onStep: (st) => {
          if (st.action === "unfinished") { unfinished = true; return; }
          collectLookupStep(st);
          traceStep(trace, st);
          if (st.action === "tool_calls" || st.action === "figure_check") trace.answerAt = 0;
          if (st.action === "tool_calls") showLive(toolStatus(st.calls), true);
          else if (st.action === "figure_check") showLive("Double-checking the numbers…", true);
          else if (st.action === "tool_results" || st.action === "narration") paintLive();
        },
      });
    } catch (e) {
      if (!signal.aborted) console.warn("coach chat tool path error:", e);
      errorText = signal.aborted
        ? STOPPED
        : "Couldn't reach Saathi right now. Try again in a moment.";
    }
    if (signal.aborted) errorText = STOPPED;
    // Flush the last scheduled live-text paint before replacing it with the
    // final reply. The timeout also releases the send button in background tabs.
    if (liveRaf) await new Promise((done) => {
      const timeout = setTimeout(done, 2000);
      requestAnimationFrame(() => { clearTimeout(timeout); done(); });
    });
    // The send box stays locked until the reply checks below have finished
    // (24 Nov: it unlocked here, a new question went out while a check was
    // still rerunning the old turn, and the old answer landed above it).
    // Write into the OWNER session's messages directly so a mid-stream
    // session switch doesn't land the reply in the wrong chat.
    let cleanedReply = stripScaffolding(replyText);
    // No rerun here any more (24 Nov 2026). Three checks used to read the
    // reply (an offer to look something up, a promise to fetch, a list with
    // no prices) and run the whole turn again with a scolding note. On the
    // replay set the first answer passes every one of those cases without
    // them, because the screener now returns prices with its rows and the
    // lookups say how to show their result. A rerun doubled the wait and made
    // a finished draft change under the reader. If one of those failures
    // comes back, add the chat to coach/replay.js and fix what the model is
    // given.
    cleanedReply = await finishReply(cleanedReply, userText, system, messages, collectLookupStep);
    let finalText = (cleanedReply && cleanedReply.trim()) ? cleanedReply : (errorText || "Saathi couldn't answer that. Try rephrasing or asking again.");
    const ex = extractChartMarker(finalText);
    finalText = ex.text || finalText;
    const chartExtra = {
      ...(ex.card && isPreview() ? { card: ex.card, cardWithText: true, ...(ex.cards && ex.cards.length > 1 ? { cards: ex.cards.slice(1) } : {}) } : {}),
      // Questions to tap next (the [[ask: ...]] marker); shown under the latest reply only.
      ...(ex.next && ex.next.length ? { next: ex.next } : {}),
      ...(unfinished && cleanedReply?.trim() ? { unfinished: true } : {}),
      ...(!cleanedReply?.trim() && finalText !== STOPPED ? { failed: true } : {}),
    };
    // Stamp the reply just after ITS question, not when it finished: chats
    // are re-sorted by ts on sync, so a slow answer used to land below a
    // later question's answer.
    let qIdx = -1;
    for (let i = ownerMessages.length - 1; i >= 0; i--) {
      if (ownerMessages[i]?.role === "user" && ownerMessages[i].text === userText) { qIdx = i; break; }
    }
    const replyTs = qIdx >= 0 ? (ownerMessages[qIdx].ts || Date.now()) + 1 : Date.now();
    clearInterval(traceTick);
    endTurn(turn);
    restoreForm();
    if (live) {
      _freshReply = live; _freshAt = Date.now();
      live.trace = freezeTrace(trace);
      live.text = finalText; live.streaming = false; live.status = false; live.ts = replyTs;
      Object.assign(live, chartExtra);
      const provenance = normalizeLookupProvenance(lookupProvenance);
      if (provenance.length) live.lookupProvenance = provenance;
    }
    else if (qIdx >= 0) ownerMessages.splice(qIdx + 1, 0, {
      role: "assistant", text: finalText, ts: replyTs, ...chartExtra,
      ...(lookupProvenance.length ? { lookupProvenance: normalizeLookupProvenance(lookupProvenance) } : {}),
    });
    else ownerMessages.push({
      role: "assistant", text: finalText, ts: replyTs, ...chartExtra,
      ...(lookupProvenance.length ? { lookupProvenance: normalizeLookupProvenance(lookupProvenance) } : {}),
    });
    // Title/timestamp refresh on the owner session
    ownerSession.updatedAt = Date.now();
    if (!ownerSession.title || ownerSession.title === "New chat") {
      // Re-derive title from first user message
      const firstUser = ownerMessages.find(m => m.role === "user" && m.text);
      if (firstUser) ownerSession.title = String(firstUser.text).slice(0, 42).replace(/\s+/g, " ").trim();
    }
    saveSessions(sessionsData);
    if (replyText && replyText.trim()) autoTitle(ownerSession, userText, finalText, () => { if (isOwnerActive()) reRenderOuter(); });
    if (replyText && replyText.trim()) {
      logChatTurn({
        userText: "", assistantText: finalText, model: "gemini-chat",
        sessionId: ownerSession.id, surface: "chat_page",
        userTs: qIdx >= 0 ? ownerMessages[qIdx]?.ts : undefined, replyTs,
        lookupProvenance,
      });
    }
    if (isOwnerActive()) reRenderOuter();
    finalPaint();
    restoreForm();
    return;
  }

  // Streaming path: push an empty placeholder bubble INTO THE OWNER
  // SESSION, then append each token as it arrives. Even if the user
  // switches sessions mid-stream, tokens land in the right chat.
  const placeholderIdx = ownerMessages.length;
  ownerMessages.push({ role: "assistant", text: "", ts: nextTs(ownerMessages), streaming: true });
  reRenderOuter();
  const lookupProvenance = [];
  const collectLookupStep = (step) => {
    if (step?.action === "tool_results") {
      lookupProvenance.push(...normalizeLookupProvenance(step.lookups));
      rememberTable(step.lookups);
    }
  };

  // Typewriter drip — decouples Gemini's burst-y token arrivals (can
  // dump 40+ chars at once) from the on-screen reveal so the user sees
  // a buttery character-by-character fill instead of jerky chunks. The
  // raw tokens accumulate into `pendingFullText`; a 20ms timer advances
  // `displayedText` one small step at a time, scaling the step with
  // backlog so we never fall too far behind the stream. When the stream
  // ends, the timer keeps running until the buffer is drained.
  let pendingFullText = "";
  let displayedText = "";
  let streamDone = false;
  // Target ≈ 60-90 chars/sec on short backlog, accelerates as backlog
  // grows so the final drain after stream-end never feels stuck.
  const dripIntervalMs = 18;
  const typewriterDrip = () => {
    const entry = ownerMessages[placeholderIdx];
    if (!entry) return true;  // abandon
    if (displayedText.length >= pendingFullText.length) {
      if (streamDone) return true;  // all caught up, stream ended
      return false;
    }
    const remaining = pendingFullText.length - displayedText.length;
    // Base 2 chars/tick ≈ 110 chars/sec. Add backlog-scaled acceleration
    // so a 300-char chunk doesn't take 2.7 seconds to reveal.
    const step = Math.min(remaining, 2 + Math.floor(remaining / 40));
    displayedText = pendingFullText.slice(0, displayedText.length + step);
    entry.text = displayedText;
    // In-place bubble update — only touch the streaming message, not
    // the whole chat list. This is 10-50× cheaper than the full
    // reRenderOuter and is what makes the reveal feel buttery.
    const outerEl = chatHost();
    const streamBubble = lastStreamBody(outerEl);
    if (streamBubble) {
      streamBubble.innerHTML = renderMarkdown(hideChartMarkers(displayedText));
      const msgs = outerEl?.querySelector("#chat-messages");
      stickBottom(msgs);
    } else {
      // Placeholder bubble's data-streaming flag not painted yet — fall
      // back to full re-render on the first couple of ticks.
      reRenderOuter();
    }
    return false;
  };
  let dripTimer = setInterval(() => {
    if (typewriterDrip()) {
      clearInterval(dripTimer);
      dripTimer = null;
    }
  }, dripIntervalMs);

  // Named distinctly from the tool path's `system`. Two same-named consts in
  // nested scopes is what produced the TDZ bug above; keeping them distinct
  // means a stray reference is a loud ReferenceError, not a silent no-op.
  const streamSystem = `${SYSTEM_PROMPT}\n\n${NO_TOOLS_NOTE}\n\n${runtimeFacts(marketStatus(), userText)}\n\n${dossier}\n\n# TONE\nKeep replies conversational and short by default (1–3 sentences). Only go longer when the user asks for explanation or depth.

Answer only the latest message. Do not restate prices or facts from earlier turns unless the user asks for them again.` + chartNote + turnLang;
  let result = null;
  try {
    result = await streamChat({
      system: streamSystem,
      messages,
      profile: "chat",
      signal: m_abortController.signal,
      onToken: (delta) => {
        if (!ownerMessages[placeholderIdx]) return;
        pendingFullText += delta;
        // Kick the timer if somehow it died.
        if (!dripTimer) {
          dripTimer = setInterval(() => {
            if (typewriterDrip()) { clearInterval(dripTimer); dripTimer = null; }
          }, dripIntervalMs);
        }
      },
    });
  } catch (e) {
    console.warn("coach stream error:", e);
  }
  streamDone = true;
  // Wait for the typewriter to drain the buffer before we restore the
  // form. Without this the user sees the Send button come back while
  // text is still typing, which reads as buggy.
  await new Promise((resolve) => {
    const waiter = setInterval(() => {
      if (displayedText.length >= pendingFullText.length) {
        clearInterval(waiter);
        if (dripTimer) { clearInterval(dripTimer); dripTimer = null; }
        resolve();
      }
    }, dripIntervalMs);
    // Safety: never wait more than 2 s (short streams should finish fast;
    // absurdly long responses will jump-to-end).
    setTimeout(() => {
      clearInterval(waiter);
      if (dripTimer) { clearInterval(dripTimer); dripTimer = null; }
      displayedText = pendingFullText;
      if (ownerMessages[placeholderIdx]) ownerMessages[placeholderIdx].text = displayedText;
      resolve();
    }, 2000);
  });
  endTurn(turn);
  restoreForm();
  const entry = ownerMessages[placeholderIdx];
  // True while the bubble still holds the stream's own text (no retry ran),
  // which is what the figure check below applies to.
  let fromStream = true;
  // Everything below runs in a try/finally so the composer is re-enabled no
  // matter what happens in here. A thrown retry used to leave the input
  // disabled and the Stop button inert — the user could not send anything
  // again without reloading the page.
  try {
  if (entry) {
    entry.streaming = false;
    const provenance = normalizeLookupProvenance(lookupProvenance);
    if (provenance.length) entry.lookupProvenance = provenance;
    // Strip any leaked scaffolding from the streamed result. Done AFTER
    // the typewriter drained so the user-visible drip looks natural;
    // doing it mid-stream would cause text to disappear as it typed
    // (jarring). At this point the stream is finished so the in-place
    // mutation is invisible.
    if (entry.text) entry.text = stripScaffolding(entry.text);
    if (result?.aborted) {
      // The student pressed Stop: whatever was written stays, marked "Not finished".
      if (entry.text.trim()) entry.unfinished = true; else entry.text = STOPPED;
    } else if (result?.error && !entry.text.trim()) {
      entry.text = "Hmm, I'm having trouble reaching my brain right now. Give it a sec and try again?";
    } else if (result?.error) {
      entry.unfinished = true;   // the connection broke halfway
    } else if (!entry.text.trim() && result?.text) {
      entry.text = result.text;
    } else if (looksLikeLookupOffer(entry.text) || looksLikeFetchPromise(entry.text)) {
      // Streaming has no tools at all, so an offer here is guaranteed to be
      // a dead end. Re-run through runAgent and replace the bubble.
      //
      // BOUNDED. runAgent can take up to MAX_TOOL_LOOPS network round trips,
      // and this await sits between `m_pending = false` and restoreForm() —
      // so an unbounded one leaves the composer showing "Saathi is
      // responding…" with a Stop button that does nothing, because
      // m_abortController was already nulled above. That is exactly the
      // stuck state reported on 2026-09-13. Never let a retry outlive the
      // user's patience: cap it, and fall back to the original text.
      const sysT = `${SYSTEM_PROMPT}

${runtimeFacts(marketStatus(), userText)}

# THIS TURN
The user asked for data. Call the tools and answer with real numbers. Do NOT ask permission.`;
      const esc = await withDeadline(runAgent({
        system: sysT, messages, profile: "fast",
        onStep: collectLookupStep,
      }), 12_000);
      const cleanEsc = stripScaffolding(esc);
      if (cleanEsc && cleanEsc.trim()) { entry.text = cleanEsc.trim(); fromStream = false; }
    } else if (!entry.text.trim() && isToolCallOnly(result?.raw)) {
      // Reply was nothing but a tool call: the model decided it needed live
      // data while on the streaming path, which has no tools wired. It was
      // right about needing a tool. Re-run through runAgent rather than
      // telling the user we went quiet.
      const sys = `${SYSTEM_PROMPT}

${runtimeFacts(marketStatus(), userText)}

# TONE
Keep replies conversational and short by default (1–3 sentences).`;
      const retry = await withDeadline(runAgent({
        system: sys, messages, profile: "fast",
        onStep: collectLookupStep,
      }), 12_000);
      entry.text = (retry && stripScaffolding(retry).trim())
        ? stripScaffolding(retry).trim()
        : "Let me pull that up — ask me once more?";
      fromStream = false;
    } else if (!entry.text.trim()) {
      entry.text = "Hmm, I went quiet there. Ask me once more?";
    }
    // C6: the no-tools path has no prices, so any price, "% today" or $/₹
    // event figure in it was made up (ADANIGREEN "₹1,845.20", real ~₹1,313).
    // Re-run the turn on the tool path; failing that, drop those sentences.
    if (fromStream && !result?.aborted && entry.text && !entry.text.startsWith("Hmm")) {
      const figs = unsourcedFigures(entry.text, figureSources(streamSystem, messages));
      if (figs.length) {
        const toolSys = `${SYSTEM_PROMPT}

${runtimeFacts(marketStatus(), userText)}

${dossier}` + (await prefetchNewsBlock(userText)) + `

# THIS TURN
Your earlier draft stated prices, moves or events that were not looked up. Call the tool for every figure you give (get_stock_price for a price or today's move, get_market_news for news), or leave the figure out.` + turnLang;
        const redo = await withDeadline(runAgent({
          system: toolSys, messages, profile: "fast",
          onStep: collectLookupStep,
        }), 12_000).catch(() => null);
        const cleanRedo = stripScaffolding(redo);
        if (cleanRedo && cleanRedo.trim()) entry.text = cleanRedo.trim();
        else entry.text = withoutInventedFigures(entry.text, figureSources(streamSystem, messages));
      }
    }
    if (!result?.aborted && entry.text && !entry.text.startsWith("Hmm")) {
      entry.text = await finishReply(entry.text, userText, streamSystem, messages, collectLookupStep);
    }
    if (result?.finishReason === "length" && entry && !entry.text.includes("maximum generation limit")) {
      entry.text += "\n\n… [Response reached maximum generation limit. Ask \"continue\" if you'd like more.]";
    }
    {
      const ex = extractChartMarker(entry.text);
      if (ex.text) entry.text = ex.text;
      if (ex.card && isPreview()) { entry.card = ex.card; entry.cardWithText = true; }
    }
    // Save the OWNER session (refresh its timestamp + title)
    ownerSession.updatedAt = Date.now();
    if (!ownerSession.title || ownerSession.title === "New chat") {
      const firstUser = ownerMessages.find(m => m.role === "user" && m.text);
      if (firstUser) ownerSession.title = String(firstUser.text).slice(0, 42).replace(/\s+/g, " ").trim();
    }
    saveSessions(sessionsData);
    if (isOwnerActive()) reRenderOuter();
    // Log the finished turn (not aborted, not error) so admin can review
    // AND so rebuildChatSessionsFromDb on the next boot reconstructs
    // the same session the user is looking at now.
    if (!result?.aborted && !result?.error && entry.text && !entry.text.startsWith("Hmm")) {
      logChatTurn({
        userText: "", assistantText: entry.text, model: "gemini-chat",
        sessionId: ownerSession.id, surface: "chat_page",
        userTs: ownerMessages[placeholderIdx - 1]?.ts, replyTs: entry.ts,
        lookupProvenance,
      });
    }
  }
  } finally {
    finalPaint();
    restoreForm();
  }
}

// Quotes too, so the result is safe as text and inside an attribute.
function escapeHtml(s) { return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function escapeAttr(s) { return escapeHtml(s); }
