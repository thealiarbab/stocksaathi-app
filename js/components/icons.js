// Line icons for the new look (css/ui.css). One drawing grid (24 x 24), one
// stroke (1.75, set in css/ui.css on .ic), no fill. They take the colour of
// the text around them. The same drawings as the December 2026 mockup sheet.
//
//   icon("search")                 a 24 px icon, hidden from screen readers
//   icon("bell", { size: 20 })     20 px
//   icon("close", { label: "Close" })   read out as "Close"
//
// Saathi (the coach) is "saathi": a face whose smile is the logo's rising
// line ("saathi-face" is the same face without the frame, for the round-
// cornered button). Never a four-point star or a speech bubble for Saathi:
// the owner turned both down on 4 Dec 2026 as the mark every AI app uses.
//
// An icon inside a button that also has text needs no label. A button with
// only an icon needs one (or an aria-label on the button itself).
import { isUi2 } from "../features/ui2.js";

// New look: Saathi's mark is two strokes, as in the Android app. Never a face
// (the owner's word); the face below stays in the old look only.
const STROKES = "<path d='M5 8.2A8 8 0 0 1 19.6 9.5 4.2 4.2 0 0 1 12.5 13'/><path d='M19 15.8A8 8 0 0 1 4.4 14.5 4.2 4.2 0 0 1 11.5 11'/>";

const PATHS = {
  "alert": "<path d='M12 4 21 19.5H3z'/><path d='M12 10v4.5M12 17v.2'/>",
  "book": "<path d='M5 5.5A1.5 1.5 0 0 1 6.5 4H19v13H6.5A1.5 1.5 0 0 0 5 18.5z'/><path d='M5 18.5A1.5 1.5 0 0 0 6.5 20H19v-3'/><path d='M9 8.5h6'/>",
  "back": "<path d='M19.5 12h-15'/><path d='m10.5 6-6 6 6 6'/>",
  "bell": "<path d='M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z'/><path d='M10 20.5a2 2 0 0 0 4 0'/>",
  "candles": "<path d='M8 4v3M8 16v4M16 3v4M16 13v5'/><path d='M6 7h4v9H6zM14 7h4v6h-4z'/>",
  "card": "<path d='M6 3.5h9l3.5 3.5v13.5H6z'/><path d='M9 12h6M9 15.5h6M9 8.5h3'/>",
  "clock": "<circle cx='12' cy='12' r='8.5'/><path d='M12 7.5V12l3 2'/>",
  "close": "<path d='m6 6 12 12M18 6 6 18'/>",
  "down": "<path d='M12 4.5v15'/><path d='m6 13.5 6 6 6-6'/>",
  "rise": "<path d='m3.5 17 5.5-5.5 4 3.5 7.5-8.5'/><path d='M15 6.5h5.5V12'/>",
  "drop": "<path d='m3.5 7 5.5 5.5 4-3.5 7.5 8.5'/><path d='M15 17.5h5.5V12'/>",
  "erase": "<path d='M9 5.5h10.5a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H9L3.5 12z'/><path d='m11.5 9.5 5 5M16.5 9.5l-5 5'/>",
  "expand": "<path d='M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5'/>",
  "home": "<path d='M3.5 10.5 12 3.5l8.5 7V20a.5.5 0 0 1-.5.5h-5V14h-6v6.5H4a.5.5 0 0 1-.5-.5z'/>",
  "line": "<path d='m3.5 16 5-6 4 3.5 7-8.5'/>",
  "leave": "<path d='M14 4.5h4.5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H14'/><path d='M4 12h11'/><path d='m11 8 4 4-4 4'/>",
  "lock": "<path d='M6 10.5h12v9H6z'/><path d='M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5'/>",
  "markets": "<path d='m3 17 5.5-5.5 4 4L21 7'/><path d='M15.5 7H21v5.5'/>",
  "minus": "<path d='M6 12h12'/>",
  "moon": "<path d='M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z'/>",
  "more": "<path d='M4 7h16M4 12h16M4 17h16'/>",
  "news": "<path d='M5 5h11v14H6.5A1.5 1.5 0 0 1 5 17.5z'/><path d='M16 9h3v8.5a1.5 1.5 0 0 1-3 0z'/><path d='M8 9h5M8 12.5h5M8 16h3'/>",
  "turn": "<rect x='3.5' y='3' width='8.5' height='14' rx='1.75'/><path d='M15.5 12.5h3.5a1.75 1.75 0 0 1 1.75 1.75v5A1.75 1.75 0 0 1 19 21H8.5'/><path d='M15 4.5a4.5 4.5 0 0 1 4.5 4.5'/><path d='m17.3 7.2 2.2 2.2 2.2-2.2'/>",
  "measure": "<path d='M5 4v16M19 4v16'/><path d='M8 12h8'/><path d='m10 9.5-2.5 2.5 2.5 2.5M14 9.5l2.5 2.5-2.5 2.5'/>",
  "compare": "<path d='m3.5 14.5 5-4.5 4 3 8-7'/><path d='m3.5 19.5 5.5-2 4.5 1.5 7-5'/>",
  "unfold": "<path d='m6 9.5 6 6 6-6'/>",
  "next": "<path d='m9 5 7 7-7 7'/>",
  "pin": "<path d='M9 4.5h6l-.8 5.5 3.3 3.5h-11L9.8 10z'/><path d='M12 13.5v6'/>",
  "plus": "<path d='M6 12h12M12 6v12'/>",
  "refresh": "<path d='M20 12a8 8 0 1 1-2.4-5.7'/><path d='M20 4v4.5h-4.5'/>",
  "replay": "<path d='M3.5 12a8.5 8.5 0 1 0 2.6-6.1'/><path d='M3.5 4v4.5H8'/><path d='M12 7.5V12l3 2'/>",
  "saathi": "<rect x='3.5' y='3.5' width='17' height='17' rx='5.5'/><circle cx='9' cy='9.8' r='1.15' fill='currentColor' stroke='none'/><circle cx='15' cy='9.8' r='1.15' fill='currentColor' stroke='none'/><path d='M7.5 13.6 10 16l2.6-1.9 3.9-3'/>",
  "saathi-face": "<circle cx='8' cy='8.5' r='1.6' fill='currentColor' stroke='none'/><circle cx='16' cy='8.5' r='1.6' fill='currentColor' stroke='none'/><path d='M5 14 8.8 17.6l4-3 6.2-4.8' stroke-width='2.2'/>",
  "save": "<path d='M6.5 4h11v16.5L12 16.5l-5.5 4z'/>",
  "search": "<circle cx='11' cy='11' r='6.5'/><path d='m20 20-4.2-4.2'/>",
  "slide": "<path d='m6 6 6 6-6 6'/><path d='m13 6 6 6-6 6'/>",
  "sort": "<path d='M4 7h16M7 12h10M10 17h4'/>",
  "star": "<path d='m12 4 2.4 5 5.6.8-4 3.9.9 5.5-4.9-2.6-4.9 2.6.9-5.5-4-3.9 5.6-.8z'/>",
  "sun": "<circle cx='12' cy='12' r='4'/><path d='M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4'/>",
  "tune": "<path d='M4 7h9M17 7h3M4 17h3M11 17h9'/><circle cx='15' cy='7' r='2'/><circle cx='9' cy='17' r='2'/>",
  "user": "<circle cx='12' cy='8.5' r='3.5'/><path d='M5 20a7 7 0 0 1 14 0'/>",
  // Added 20 Dec 2026, when the emoji left the current look.
  "eye": "<path d='M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z'/><circle cx='12' cy='12' r='3'/>",
  "eye-off": "<path d='M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z'/><circle cx='12' cy='12' r='3'/><path d='m4 4 16 16'/>",
  "calendar": "<path d='M4.5 6.5h15v13h-15z'/><path d='M4.5 10.5h15M8.5 4v4M15.5 4v4'/>",
  "mail": "<path d='M3.5 6h17v12h-17z'/><path d='m3.5 6.5 8.5 6.5 8.5-6.5'/>",
  "fall": "<path d='m3 7 5.5 5.5 4-4L21 17'/><path d='M15.5 17H21v-5.5'/>",
  "hourglass": "<path d='M7 3.5h10M7 20.5h10'/><path d='M8 3.5c0 4 8 4.5 8 8.5s-8 4.5-8 8.5M16 3.5c0 4-8 4.5-8 8.5s8 4.5 8 8.5'/>",
  "shield": "<path d='M12 3.5 19 6v5.5c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z'/>",
  "scale": "<path d='M12 4v16M8 20h8M5 7h14'/><path d='m5 7-2.5 6a2.5 2.5 0 0 0 5 0zM19 7l-2.5 6a2.5 2.5 0 0 0 5 0z'/>",
  "bolt": "<path d='M13 3 5 13.5h6L10 21l8-10.5h-6z'/>",
  "brain": "<path d='M12 5.5a3 3 0 0 0-5.5 1.5 3 3 0 0 0-2 5 3 3 0 0 0 2 5 3 3 0 0 0 5.5 1.5z'/><path d='M12 5.5a3 3 0 0 1 5.5 1.5 3 3 0 0 1 2 5 3 3 0 0 1-2 5 3 3 0 0 1-5.5 1.5'/>",
  "bank": "<path d='M3.5 9.5 12 4l8.5 5.5z'/><path d='M6.5 9.5v7.5M10 9.5v7.5M14 9.5v7.5M17.5 9.5v7.5M4 20h16'/>",
  "pie": "<circle cx='12' cy='12' r='8.5'/><path d='M12 3.5V12l6 6'/>",
  "gold": "<path d='M5 15h5l1 4.5H4zM14 15h5l1 4.5h-7zM9.5 10.5h5l1 4.5h-7z'/>",
  "sprout": "<path d='M12 20.5V12'/><path d='M12 12C12 8 9 5.5 5 5.5c0 4 3 6.5 7 6.5zM12 14c0-3.5 2.5-6 6.5-6 0 3.5-2.5 6-6.5 6z'/>",
  "cap": "<path d='M2.5 9.5 12 5l9.5 4.5L12 14z'/><path d='M6.5 11.5V16c1.5 1.3 3.5 2 5.5 2s4-.7 5.5-2v-4.5M21.5 9.5v5'/>",
  "pause": "<path d='M9 6v12M15 6v12'/>",
  "send": "<path d='M12 19V5'/><path d='m6 11 6-6 6 6'/>",
  "dots": "<path d='M12 5v.2M12 12v.2M12 19v.2' stroke-width='2.6'/>",
  "slash": "<path d='M14.5 6 9.5 18'/>",
  "bag": "<path d='M4 8.5h16v10.5H4z'/><path d='M9 8.5V6a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2.5M4 13h16'/>",
  "check": "<path d='m5 12.5 4.5 4.5L19 7.5'/>",
  "info": "<circle cx='12' cy='12' r='8.5'/><path d='M12 11v5.5M12 7.8v.2'/>",
};

export const ICON_NAMES = Object.keys(PATHS);

export function icon(name, { size = 24, label = "", cls = "" } = {}) {
  const d = (name === "saathi" || name === "saathi-face") && isUi2() ? STROKES : PATHS[name];
  if (!d) return "";
  const a11y = label
    ? `role="img" aria-label="${String(label).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;")}"`
    : 'aria-hidden="true"';
  return `<svg class="ic${cls ? " " + cls : ""}" width="${size}" height="${size}" viewBox="0 0 24 24" ${a11y} focusable="false">${d}</svg>`;
}
