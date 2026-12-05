/*
  What the seller and owner pages share: the page frame with its menu, the
  key-figure tiles, the dark "ledger" rows, money typed as rupees, pop-ups that
  have their own address, and a few small pieces of markup.

  consoleView() builds a page from a list of tabs. Each tab is its own file that
  exports  render(box, ctx, shell)  and may return { update, cleanup, refresh }.
*/

import { html, $, $$, mount, onClick, imageUrl } from "./dom.js";
import { icon } from "./icons.js";
import { state } from "./store.js";
import { navigate } from "./router.js";
import { emptyState } from "./parts.js";
import { openModal, dismissModal, toast, setTitle } from "./ui.js";

let live = null;

// ---------------------------------------------------------------------------
// The frame: a menu on the left (a row of tabs on small screens) and one page
// ---------------------------------------------------------------------------
function frame(config) {
  return html`
    <div class="wrap">
      <div class="console">
        <nav class="cnav" aria-label="${config.title}">
          <div class="cnav-head">${config.title}<small>${config.who(state.user)}</small></div>
          <div class="cnav-tabs">
            ${config.tabs.map(
              (tab) => html`
                <a href="#${config.base}/${tab.key}" data-tab="${tab.key}" aria-current="false">
                  ${icon(tab.icon)}<span>${tab.label}</span><span class="cnav-badge" data-badge="${tab.key}" hidden></span>
                </a>`
            )}
          </div>
        </nav>
        <div class="console-main" id="console-main" tabindex="-1"></div>
      </div>
    </div>`;
}

export const loadingBlock = () => html`<div class="skeleton sk-console" role="status" aria-label="Loading"></div>`;

export function failureBlock(problem) {
  return emptyState({
    iconName: "alert",
    title: "This page did not load",
    text: (problem && problem.message) || "Please check your connection and try again.",
    action: html`<button class="btn btn-primary" type="button" data-click="con-retry">Try again</button>`,
  });
}

function markCurrent(key) {
  for (const link of $$(".cnav a[data-tab]")) {
    const selected = link.dataset.tab === key;
    link.setAttribute("aria-current", selected ? "page" : "false");
    if (selected) {
      const strip = link.parentElement;
      const bounds = strip.getBoundingClientRect();
      const tab = link.getBoundingClientRect();
      if (tab.left < bounds.left) strip.scrollLeft += tab.left - bounds.left - 8;
      if (tab.right > bounds.right) strip.scrollLeft += tab.right - bounds.right + 8;
    }
  }
}

function applyBadges(badges) {
  for (const node of $$("[data-badge]")) {
    const count = badges && badges[node.dataset.badge];
    node.hidden = !count;
    node.textContent = count ? (count > 99 ? "99+" : String(count)) : "";
  }
}

/** Ask the server what is new. The first answer is only a starting point. */
async function poll(page, quiet) {
  const { config } = page;
  if (!config.check || !page.alive) return;
  try {
    const result = await config.check();
    if (!page.alive) return;
    applyBadges(result.badges);
    if (!quiet && page.stamp !== null && result.stamp > page.stamp) {
      toast(config.news(result), {
        action: { label: "View", run: () => navigate(config.newsPath) },
        timeout: 8000,
      });
      if (page.view && page.view.refresh) page.view.refresh();
    }
    page.stamp = result.stamp;
  } catch (problem) {
    /* Try again at the next check. */
  }
}

function endTab(page) {
  page.ticket += 1;
  const view = page.view;
  page.view = null;
  page.key = "";
  dismissModal();
  if (view && view.cleanup) {
    try {
      view.cleanup();
    } catch (problem) {
      console.error(problem);
    }
  }
}

function showTabFailure(page, problem) {
  console.error(problem);
  page.key = "";
  mount(page.main, failureBlock(problem));
}

async function showTab(page, next) {
  const { config } = page;
  const key = next.params.tab || config.tabs[0].key;
  const tab = config.tabs.find((item) => item.key === key);
  page.ctx = next;
  markCurrent(tab ? key : "");

  if (!tab) {
    endTab(page);
    mount(page.main, emptyState({
      iconName: "search",
      title: "We could not find that page",
      text: "Pick something from the menu.",
      action: html`<a class="btn btn-primary" href="#${config.base}/${config.tabs[0].key}">Go to ${config.tabs[0].label}</a>`,
    }));
    return;
  }
  if (page.key === key && page.view) {
    if (page.view.update) await page.view.update(next);
    return;
  }

  endTab(page);
  const ticket = (page.ticket += 1);
  page.key = key;
  setTitle(tab.label + " · " + config.title);
  mount(page.main, loadingBlock());

  let loaded;
  try {
    loaded = await tab.load();
  } catch (problem) {
    if (ticket === page.ticket) showTabFailure(page, problem);
    return;
  }
  if (ticket !== page.ticket) return;

  const shell = {
    base: config.base,
    refreshBadges: () => poll(page, true),
  };
  let view = null;
  try {
    view = (await loaded.render(page.main, next, shell)) || {};
  } catch (problem) {
    if (ticket === page.ticket) showTabFailure(page, problem);
    return;
  }
  if (ticket !== page.ticket) {
    if (view.cleanup) view.cleanup();
    return;
  }
  page.view = view;
}

/**
 * consoleView({ base, title, who(user), tabs, check?, news?, newsPath? })
 *   tabs   [{ key, label, icon, load: () => import("...") }]
 *   check  async () => ({ badges: { tabKey: number }, stamp: number })  checked every 20 seconds;
 *          when stamp grows, news(result) is shown as a message.
 * Returns the render() function for a route.
 */
export function consoleView(config) {
  return async function render(ctx) {
    const page = {
      config,
      ctx,
      main: null,
      key: "",
      view: null,
      ticket: 0,
      stamp: null,
      alive: true,
      timer: 0,
      watch: null,
    };
    live = page;
    mount(ctx.root, frame(config));
    page.main = $("#console-main");

    page.watch = () => {
      if (!document.hidden) poll(page, false);
    };
    document.addEventListener("visibilitychange", page.watch);
    page.timer = setInterval(page.watch, 20000);
    poll(page, true);

    await showTab(page, ctx);

    return {
      update: (next) => showTab(page, next),
      cleanup() {
        page.alive = false;
        clearInterval(page.timer);
        document.removeEventListener("visibilitychange", page.watch);
        endTab(page);
        if (live === page) live = null;
      },
    };
  };
}

onClick("con-retry", () => {
  if (!live) return;
  live.key = "";
  showTab(live, live.ctx);
});

// ---------------------------------------------------------------------------
// Pop-ups that have their own address (#/owner/orders/12, #/seller/items/new)
// ---------------------------------------------------------------------------
/**
 * The Back button closes the window, and a reload brings it back. Closing it
 * on screen returns to the list: one step back if the person came from the
 * list, otherwise straight to the list's address.
 */
export function routedModal(listPath) {
  let shown = null;
  let cameFromList = false;
  return {
    /** Call from a click on a link, just before navigating to the pop-up's address. */
    arrived() {
      cameFromList = true;
    },
    isShowing(key) {
      return shown === key && $("#modal").open;
    },
    show(key, config) {
      if (this.isShowing(key)) return;
      shown = key;
      openModal(
        Object.assign({}, config, {
          onClose: () => {
            shown = null;
            if (config.onClose) config.onClose();
            if (cameFromList) {
              cameFromList = false;
              history.back();
            } else {
              navigate(listPath, { replace: true });
            }
          },
        })
      );
    },
    /** The address no longer asks for the window, so put it away quietly. */
    hide() {
      cameFromList = false;
      if (shown !== null) {
        shown = null;
        dismissModal();
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Money typed as rupees
// ---------------------------------------------------------------------------
/** "1,250.50" -> 125050. Returns null when the text is not an amount. */
export function rupeesToPaise(text) {
  const clean = String(text === null || text === undefined ? "" : text).replace(/[₹,\s]/g, "");
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(clean)) return null;
  const parts = clean.split(".");
  return Number(parts[0]) * 100 + Number(((parts[1] || "") + "00").slice(0, 2));
}

/** 125000 -> "1250" and 125050 -> "1250.50": whole rupees stay whole, others get two decimals. */
export function paiseToRupees(paise) {
  const value = Math.round(Number(paise) || 0);
  return value % 100 === 0 ? String(value / 100) : (value / 100).toFixed(2);
}

/** Whole number from a text box. Returns null when it is not one inside the range. */
export function wholeNumber(text, low, high) {
  const clean = String(text === null || text === undefined ? "" : text).trim();
  if (!/^\d{1,9}$/.test(clean)) return null;
  const value = Number(clean);
  return value >= low && value <= high ? value : null;
}

// ---------------------------------------------------------------------------
// Pieces of markup
// ---------------------------------------------------------------------------
export function pageHead({ title, sub = "", actions = "" }) {
  return html`
    <div class="console-head">
      <div>
        <h1 class="console-title">${title}</h1>
        ${sub ? html`<p class="console-sub">${sub}</p>` : ""}
      </div>
      ${actions ? html`<div class="console-actions">${actions}</div>` : ""}
    </div>`;
}

/** A key figure. With an href it is a link; attn colours it hi-vis. */
export function statTile({ label, value, note = "", href = "", attn = false }) {
  const inner = html`<span class="stat-label">${label}</span><span class="stat-value">${value}</span>${note ? html`<span class="stat-note">${note}</span>` : ""}`;
  return href
    ? html`<a class="stat ${attn ? "stat-attn" : ""}" href="${href}">${inner}</a>`
    : html`<div class="stat ${attn ? "stat-attn" : ""}">${inner}</div>`;
}

/** One line of the dark ledger: name, dots, figure. */
export function ledgerRow(name, value, options = {}) {
  return html`
    <div class="lg-row ${options.hot ? "lg-hot" : ""}">
      <span class="lg-name">${name}</span>
      <span class="lg-dots" aria-hidden="true"></span>
      <span class="lg-value">${value}</span>
      ${options.note ? html`<span class="lg-note">${options.note}</span>` : ""}
    </div>`;
}

/** The item's photo, or the emoji of its category. */
export function thumb(product) {
  const url = imageUrl(product.image_url);
  return html`<span class="thumb" data-hue="${product.category_hue}">${
    url ? html`<img src="${url}" alt="" loading="lazy" decoding="async">` : html`<span aria-hidden="true">${product.category_emoji}</span>`
  }</span>`;
}

/** An on/off switch. quiet: no visible words, the label is only read aloud. */
export function switchBox({ checked, label, change = "", id = "", name = "", quiet = false }) {
  return html`
    <label class="switch">
      <input type="checkbox" ${name ? html`name="${name}"` : ""} ${change ? html`data-change="${change}"` : ""} ${id !== "" ? html`data-id="${id}"` : ""} ${checked ? "checked" : ""} ${quiet ? html`aria-label="${label}"` : ""}>
      <span class="track" aria-hidden="true"></span>
      ${quiet ? "" : html`<span>${label}</span>`}
    </label>`;
}

/** A search box for the top of a list. */
export function searchBox({ id, value, placeholder, input }) {
  return html`
    <div class="con-search">
      ${icon("search")}
      <label class="vh" for="${id}">${placeholder}</label>
      <input class="input" id="${id}" type="search" value="${value}" placeholder="${placeholder}" data-input="${input}" autocomplete="off" maxlength="80">
    </div>`;
}

/** Copy text for the person. Falls back to a hint when the browser refuses. */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast("Copied.");
  } catch (problem) {
    toast("Select the text and press Ctrl+C to copy it.", { kind: "bad" });
  }
}
