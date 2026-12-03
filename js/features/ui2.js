// The new look (UI revamp, December 2026). One switch, read once per page
// load: the inline script at the top of index.html copies
// localStorage["ss.ui2"] onto <html data-ui="2"> before the first paint, and
// css/ui.css styles only under that attribute. isUi2() reads the attribute,
// so the stylesheet and the page code cannot disagree inside one load.
//
//   ?ui2=1   turn it on in this browser
//   ?ui2=0   turn it off, and keep it off for an owner account too
//
// Owner accounts get it on by default (adoptOwner). Everyone else stays on
// the current look until the owner approves a rollout.
export const UI2_KEY = "ss.ui2";

export function isUi2() {
  try { return document.documentElement.getAttribute("data-ui") === "2"; } catch { return false; }
}

let adopted = false;
/** Call when the signed-in account is known. Takes effect on the next load. */
export function adoptOwner(isOwner) {
  if (!isOwner || adopted) return;
  adopted = true;
  try { if (localStorage.getItem(UI2_KEY) == null) localStorage.setItem(UI2_KEY, "1"); } catch {}
}
