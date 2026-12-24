// The new look (UI revamp, December 2026). One switch, read once per page
// load: the inline script at the top of index.html copies
// localStorage["ss.ui2"] onto <html data-ui="2"> before the first paint, and
// css/ui.css styles only under that attribute. isUi2() reads the attribute,
// so the stylesheet and the page code cannot disagree inside one load.
//
//   ?ui2=1   turn it on in this browser
//   ?ui2=0   turn it off, and keep it off for an owner account too
//
// Without a choice in this browser, the page's inline script decides: off in
// the source files, on in the deployed pages when NEW_LOOK_FOR_ALL in
// build/bundle.mjs is true. A choice made here or with ?ui2= always wins.
export const UI2_KEY = "ss.ui2";

export function isUi2() {
  try { return document.documentElement.getAttribute("data-ui") === "2"; } catch { return false; }
}

/** Offer the switch? In the new look always; in the old one only to a browser
 *  that came back from the new one, so nobody hears of it before a release. */
export function canSwitchLook() {
  if (isUi2()) return true;
  try { return localStorage.getItem(UI2_KEY) === "0"; } catch { return false; }
}

/** The student's own choice, kept in this browser. Loads the page again. */
export function chooseLook(on) {
  try { localStorage.setItem(UI2_KEY, on ? "1" : "0"); } catch {}
  const u = new URL(location.href);
  u.searchParams.delete("ui2");
  if (u.href === location.href) location.reload();
  else location.replace(u.href);
}

let adopted = false;
/** Call when the signed-in account is known. Takes effect on the next load. */
export function adoptOwner(isOwner) {
  if (!isOwner || adopted) return;
  adopted = true;
  try { if (localStorage.getItem(UI2_KEY) == null) localStorage.setItem(UI2_KEY, "1"); } catch {}
}
