// =============================================================================
// TOAST — Tiny ephemeral notifications. Stacks in bottom-center.
// Usage: toast({ kind: "success", message: "Bought 2 RELIANCE" })
// =============================================================================
import { icon as lineIcon } from "./icons.js";


let root;
function ensureRoot() {
  if (!root) root = document.getElementById("toast-root") || document.body;
  return root;
}

const ICONS = {
  success: lineIcon("check", { size: 18 }),
  error: lineIcon("close", { size: 18 }),
  warn: lineIcon("alert", { size: 18 }),
  info: lineIcon("info", { size: 18 }),
};

/** action: { label, onTap } puts one button into the toast. */
export function toast({ kind = "info", message, duration = 3500, action = null }) {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.innerHTML = `
    <span class="toast-icon">${ICONS[kind] || ICONS.info}</span>
    <span>${escapeHtml(message)}</span>${action ? `<button type="button" class="toast-act">${escapeHtml(action.label)}</button>` : ""}
  `;
  ensureRoot().appendChild(el);
  // A tap closes it. People tapped toasts and nothing happened (118 angry
  // taps on one in the week to 3 Dec 2026), and a toast sits over the page.
  let gone = false;
  const close = () => {
    if (gone) return;
    gone = true;
    el.classList.add("leaving");
    setTimeout(() => el.remove(), 280);
  };
  if (action) el.querySelector(".toast-act").addEventListener("click", action.onTap);
  el.addEventListener("click", close);
  setTimeout(close, duration);
}

function escapeHtml(s) {
  const d = document.createElement("div");
  d.textContent = String(s ?? "");
  return d.innerHTML;
}
