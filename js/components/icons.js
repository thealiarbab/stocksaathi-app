// Line icons for the new look (css/ui.css). One drawing grid (24 x 24), one
// stroke (1.75, set in css/ui.css on .ic), no fill. They take the colour of
// the text around them. The same drawings as the December 2026 mockup sheet.
//
//   icon("search")                 a 24 px icon, hidden from screen readers
//   icon("bell", { size: 20 })     20 px
//   icon("close", { label: "Close" })   read out as "Close"
//
// An icon inside a button that also has text needs no label. A button with
// only an icon needs one (or an aria-label on the button itself).
const PATHS = {
  "alert": "<path d='M12 4 21 19.5H3z'/><path d='M12 10v4.5M12 17v.2'/>",
  "back": "<path d='M19.5 12h-15'/><path d='m10.5 6-6 6 6 6'/>",
  "bell": "<path d='M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z'/><path d='M10 20.5a2 2 0 0 0 4 0'/>",
  "card": "<path d='M6 3.5h9l3.5 3.5v13.5H6z'/><path d='M9 12h6M9 15.5h6M9 8.5h3'/>",
  "clock": "<circle cx='12' cy='12' r='8.5'/><path d='M12 7.5V12l3 2'/>",
  "close": "<path d='m6 6 12 12M18 6 6 18'/>",
  "coach": "<path d='M4.5 4.5h15a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H10l-5 4v-4h-.5a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1z'/>",
  "down": "<path d='M12 4.5v15'/><path d='m6 13.5 6 6 6-6'/>",
  "erase": "<path d='M9 5.5h10.5a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H9L3.5 12z'/><path d='m11.5 9.5 5 5M16.5 9.5l-5 5'/>",
  "home": "<path d='M3.5 10.5 12 3.5l8.5 7V20a.5.5 0 0 1-.5.5h-5V14h-6v6.5H4a.5.5 0 0 1-.5-.5z'/>",
  "lock": "<path d='M6 10.5h12v9H6z'/><path d='M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5'/>",
  "markets": "<path d='m3 17 5.5-5.5 4 4L21 7'/><path d='M15.5 7H21v5.5'/>",
  "minus": "<path d='M6 12h12'/>",
  "more": "<path d='M4 7h16M4 12h16M4 17h16'/>",
  "news": "<path d='M5 5h11v14H6.5A1.5 1.5 0 0 1 5 17.5z'/><path d='M16 9h3v8.5a1.5 1.5 0 0 1-3 0z'/><path d='M8 9h5M8 12.5h5M8 16h3'/>",
  "next": "<path d='m9 5 7 7-7 7'/>",
  "plus": "<path d='M6 12h12M12 6v12'/>",
  "replay": "<path d='M3.5 12a8.5 8.5 0 1 0 2.6-6.1'/><path d='M3.5 4v4.5H8'/><path d='M12 7.5V12l3 2'/>",
  "save": "<path d='M6.5 4h11v16.5L12 16.5l-5.5 4z'/>",
  "search": "<circle cx='11' cy='11' r='6.5'/><path d='m20 20-4.2-4.2'/>",
  "slide": "<path d='m6 6 6 6-6 6'/><path d='m13 6 6 6-6 6'/>",
  "sort": "<path d='M4 7h16M7 12h10M10 17h4'/>",
  "spark": "<path d='M12 3.5 14 10l6.5 2-6.5 2-2 6.5-2-6.5-6.5-2 6.5-2z'/>",
  "star": "<path d='m12 4 2.4 5 5.6.8-4 3.9.9 5.5-4.9-2.6-4.9 2.6.9-5.5-4-3.9 5.6-.8z'/>",
  "tune": "<path d='M4 7h9M17 7h3M4 17h3M11 17h9'/><circle cx='15' cy='7' r='2'/><circle cx='9' cy='17' r='2'/>",
};

export const ICON_NAMES = Object.keys(PATHS);

export function icon(name, { size = 24, label = "", cls = "" } = {}) {
  const d = PATHS[name];
  if (!d) return "";
  const a11y = label
    ? `role="img" aria-label="${String(label).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;")}"`
    : 'aria-hidden="true"';
  return `<svg class="ic${cls ? " " + cls : ""}" width="${size}" height="${size}" viewBox="0 0 24 24" ${a11y} focusable="false">${d}</svg>`;
}
