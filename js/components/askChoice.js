// In-app choice box (O14). The native confirm() it replaces can be
// dismissed by a mobile WebView with no input at all. Resolves "ok" for the
// primary button, "cancel" for the other, "dismiss" for a tap outside, Esc,
// Back or leaving the page. `danger` is for a step that takes something away: red
// button, and the safe answer has the focus.
import { onBackdropClick } from "./backdrop.js";
import { openLayer } from "../layers.js";

function escapeHtml(s) { const d = document.createElement("div"); d.textContent = String(s ?? ""); return d.innerHTML; }

export function askChoice({ title, body, okLabel, cancelLabel, danger = false }) {
  return new Promise((resolve) => {
    const modalRoot = document.getElementById("modal-root");
    if (!modalRoot) { resolve("dismiss"); return; }
    modalRoot.innerHTML = `
      <div class="modal-overlay" id="choice-overlay" role="dialog" aria-modal="true" aria-labelledby="choice-title">
        <div class="modal" style="max-width: 420px;">
          <div class="modal-head">
            <div class="modal-icon warn" aria-hidden="true">!</div>
            <div><h2 id="choice-title">${escapeHtml(title)}</h2></div>
          </div>
          <div class="modal-body"><p style="margin:0;">${escapeHtml(body)}</p></div>
          <div class="modal-foot">
            <button class="btn btn-outline" id="choice-cancel">${escapeHtml(cancelLabel)}</button>
            <button class="btn ${danger ? "btn-sell" : "btn-primary"}" id="choice-ok">${escapeHtml(okLabel)}</button>
          </div>
        </div>
      </div>`;
    const overlay = modalRoot.querySelector("#choice-overlay");
    const done = (v) => {
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("ss:navigate", onLeave);
      gone();
      if (overlay.isConnected) modalRoot.innerHTML = "";
      resolve(v);
    };
    const onKey = (e) => { if (e.key === "Escape") done("dismiss"); };
    const onLeave = () => done("dismiss");
    document.addEventListener("keydown", onKey);
    window.addEventListener("ss:navigate", onLeave);
    onBackdropClick(overlay, () => done("dismiss"));
    const gone = openLayer(() => done("dismiss"), { alive: () => overlay.isConnected });
    modalRoot.querySelector("#choice-cancel").addEventListener("click", () => done("cancel"));
    modalRoot.querySelector("#choice-ok").addEventListener("click", () => done("ok"));
    setTimeout(() => modalRoot.querySelector(danger ? "#choice-cancel" : "#choice-ok")?.focus(), 50);
  });
}
