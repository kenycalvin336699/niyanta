/*
  Icons. Each one is a simple outline drawn on a 24 x 24 grid.
  icon("cart") gives a ready-to-use <svg>. Colour follows the text colour.
*/

import { raw } from "./dom.js";

const PATHS = {
  search: '<circle cx="11" cy="11" r="6.8"/><path d="m20 20-3.9-3.9"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  minus: '<path d="M5 12h14"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  "chevron-left": '<path d="m15 5-7 7 7 7"/>',
  "chevron-right": '<path d="m9 5 7 7-7 7"/>',
  "chevron-down": '<path d="m5 9 7 7 7-7"/>',
  "arrow-right": '<path d="M5 12h14M13 6l6 6-6 6"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',

  cart: '<circle cx="9.5" cy="19.5" r="1.6"/><circle cx="17.5" cy="19.5" r="1.6"/><path d="M2.5 3.5h2.8l2.3 11.3a1.5 1.5 0 0 0 1.5 1.2h8.2a1.5 1.5 0 0 0 1.5-1.1L20.5 8H6.1"/>',
  bag: '<path d="M5.2 8h13.6l-1 12.5H6.2z"/><path d="M9 8V6.5a3 3 0 0 1 6 0V8"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12.2A2 2 0 0 0 9 21h6a2 2 0 0 0 2-1.8L18 7M9 7V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V7"/>',
  receipt: '<path d="M5.5 3h13v18l-3.25-2-3.25 2-3.25-2-3.25 2z"/><path d="M9 8h6M9 12h6"/>',
  box: '<path d="M3.5 7.6 12 3l8.5 4.6v8.8L12 21l-8.5-4.6z"/><path d="M3.8 7.8 12 12.3l8.2-4.5M12 12.3V21"/>',
  truck: '<path d="M2.5 5.5h11v11h-11z"/><path d="M13.5 9h4.2l2.8 3.4v4.1h-7"/><circle cx="7" cy="17.8" r="2"/><circle cx="17" cy="17.8" r="2"/>',
  bolt: '<path d="M13 2.5 5 13.5h6l-1 8 8-11h-6z"/>',
  store: '<path d="M3.5 9 5 4h14l1.5 5"/><path d="M3.5 9a2.75 2.75 0 0 0 5.5 0 2.75 2.75 0 0 0 6 0 2.75 2.75 0 0 0 5.5 0"/><path d="M5 12.5V20h14v-7.5"/><path d="M10 20v-4.5h4V20"/>',
  inbox: '<path d="M3.5 13.5 6 5h12l2.5 8.5V19h-17z"/><path d="M3.5 13.5H8l1 2.5h6l1-2.5h4.5"/>',

  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.2 3.6-7 8-7s8 2.8 8 7"/>',
  users: '<circle cx="9" cy="8.5" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6"/><path d="M16 5.2a3.4 3.4 0 0 1 0 6.6M18 14.4c2.2.7 3.5 2.6 3.5 5.6"/>',
  logout: '<path d="M9 4H5.5A1.5 1.5 0 0 0 4 5.5v13A1.5 1.5 0 0 0 5.5 20H9M16 8l4 4-4 4M20 12H9"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M16 7l3 3M14 9l2 2"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  "eye-off": '<path d="M4 4l16 16"/><path d="M9.9 5.7a9 9 0 0 1 2.1-.2c6 0 9.5 6.5 9.5 6.5a16 16 0 0 1-3 3.7M6.4 7.7A15.5 15.5 0 0 0 2.5 12S6 18.5 12 18.5c1.1 0 2.1-.2 3-.5"/><path d="M10 10a3 3 0 0 0 4 4"/>',
  phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a1.5 1.5 0 0 1-1.6 1.5C10.5 20 4 13.5 3.5 5.6A1.5 1.5 0 0 1 5 4z"/>',

  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.7v.1"/>',
  alert: '<path d="M12 3.5 2.8 19.5h18.4z"/><path d="M12 10v4.5M12 17.2v.1"/>',
  ban: '<circle cx="12" cy="12" r="9"/><path d="m5.7 5.7 12.6 12.6"/>',

  grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.2"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.2"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.2"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.2"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.1M4.5 12h.1M4.5 18h.1"/>',

  print: '<path d="M7 9V3.5h10V9"/><rect x="3.5" y="9" width="17" height="8" rx="2"/><path d="M7 14h10v6.5H7z"/>',
  refresh: '<path d="M20 11.5A8 8 0 0 0 5.6 7M4 4v4h4"/><path d="M4 12.5A8 8 0 0 0 18.4 17M20 20v-4h-4"/>',
  download: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',
  upload: '<path d="M12 16V5M7 9l5-5 5 5M5 20h14"/>',
  edit: '<path d="M4 20v-4.2L15.8 4a2.1 2.1 0 0 1 3 0l1.2 1.2a2.1 2.1 0 0 1 0 3L8.2 20z"/><path d="m13.5 6.5 4 4"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M15.5 8.5V6A1.5 1.5 0 0 0 14 4.5H6A1.5 1.5 0 0 0 4.5 6v8A1.5 1.5 0 0 0 6 15.5h2.5"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><circle cx="9" cy="10" r="1.7"/><path d="m4 18 5-5 3.5 3.5 3-3L20 17"/>',

  percent: '<path d="M19 5 5 19"/><circle cx="7.2" cy="7.2" r="2.3"/><circle cx="16.8" cy="16.8" r="2.3"/>',
  wallet: '<path d="M17 7.5V5.5a1 1 0 0 0-1-1H6A2.5 2.5 0 0 0 3.5 7v10A2.5 2.5 0 0 0 6 19.5h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2H5.5"/><circle cx="16" cy="13.5" r="1"/>',
  chart: '<path d="M5 20v-8M12 20V5M19 20v-5"/><path d="M3 20.5h18"/>',
  sliders: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/>',
};

export const ICON_NAMES = Object.keys(PATHS);

/** icon("cart") or icon("cart", "icon-lg") */
export function icon(name, extra = "") {
  const body = PATHS[name] || PATHS.info;
  return raw(
    '<svg class="icon' + (extra ? " " + extra : "") + '" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' +
      body +
      "</svg>"
  );
}

/** The brick-bond logo, drawn with the shop's orange. */
export function brandMark(extra = "") {
  return raw(
    '<svg class="brand-mark' + (extra ? " " + extra : "") + '" viewBox="0 0 40 40" aria-hidden="true" focusable="false">' +
      '<rect width="40" height="40" rx="9" fill="#07585c"/>' +
      '<g stroke="#fff8eb" stroke-width="2.6" fill="none">' +
      '<path d="M0 13.3h40M0 26.6h40"/>' +
      '<path d="M20 0v13.3M10 13.3v13.3M30 13.3v13.3M20 26.6V40"/>' +
      "</g></svg>"
  );
}
