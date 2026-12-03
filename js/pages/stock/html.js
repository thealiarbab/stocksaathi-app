// Text made safe to put inside page markup. Shared by the stock page and the
// order code.
function escapeHtml(s) { const d = document.createElement("div"); d.textContent = String(s ?? ""); return d.innerHTML; }
function escapeAttr(s) { return String(s ?? "").replace(/"/g, "&quot;").replace(/</g, "&lt;"); }

export { escapeHtml, escapeAttr };
