/*
  The shop front: the rate board at the top, categories on the side, and the
  items as cards or as a price list. An item opens in a pop-up window and has
  its own address (#/item/12), so it can be shared.
*/

import { html, $, mount, onClick, onChange } from "../lib/dom.js";
import { icon } from "../lib/icons.js";
import {
  state, loadCatalog, categoryOf, hueOf, canBuy, isBuyer, subscribe, homePath, buyerApp,
} from "../lib/store.js";
import { productMedia, priceTag, emptyState, skeletonCards } from "../lib/parts.js";
import { qtySlot } from "../lib/cartui.js";
import { navigate } from "../lib/router.js";
import { money, plural, quantityText } from "../lib/format.js";
import { openModal, closeModal, setTitle, toast } from "../lib/ui.js";

const PAGE_SIZE = 60;
const LAYOUT_KEY = "mm_layout";
let boardPlayed = false;
let live = null; // the open shop page, or null

const bool = (value) => (value ? "true" : "false");

function savedLayout() {
  try {
    return localStorage.getItem(LAYOUT_KEY) === "list" ? "list" : "grid";
  } catch (problem) {
    return "grid";
  }
}

function saveLayout(value) {
  try {
    localStorage.setItem(LAYOUT_KEY, value);
  } catch (problem) {
    /* not important */
  }
}

// ---------------------------------------------------------------------------
// Reading the address
// ---------------------------------------------------------------------------
function readFilters(ctx) {
  const cat = parseInt(ctx.query.get("cat"), 10);
  const sort = ctx.query.get("sort");
  return {
    cat: Number.isInteger(cat) && cat > 0 ? cat : 0,
    q: (ctx.query.get("q") || "").trim().slice(0, 80),
    sort: sort === "low" || sort === "high" || sort === "name" ? sort : "",
    item: ctx.params.id ? parseInt(ctx.params.id, 10) || 0 : 0,
  };
}

function queryString(f) {
  const params = new URLSearchParams();
  if (f.cat) params.set("cat", String(f.cat));
  if (f.q) params.set("q", f.q);
  if (f.sort) params.set("sort", f.sort);
  const text = params.toString();
  return text ? "?" + text : "";
}

const shopPath = (f, changes = {}) => "/" + queryString(Object.assign({}, f, changes));
const itemPath = (f, id) => "/item/" + id + queryString(f);

// ---------------------------------------------------------------------------
// Finding and sorting items
// ---------------------------------------------------------------------------
function haystack(product) {
  if (!product._text) {
    const category = categoryOf(product);
    product._text = [product.name, product.spec, product.description, category ? category.name : ""]
      .join(" ")
      .toLowerCase();
  }
  return product._text;
}

function relevance(product, terms) {
  const name = product.name.toLowerCase();
  let score = 0;
  for (const term of terms) {
    if (name.startsWith(term)) score += 4;
    else if (name.includes(" " + term)) score += 3;
    else if (name.includes(term)) score += 2;
    else score += 1;
  }
  return score;
}

function visibleItems(f) {
  let list = state.catalog.products.slice();
  if (f.cat) list = list.filter((product) => product.category_id === f.cat);
  const terms = f.q.toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length) list = list.filter((product) => terms.every((term) => haystack(product).includes(term)));

  const stock = (a, b) => Number(b.in_stock) - Number(a.in_stock);
  if (f.sort === "low") list.sort((a, b) => stock(a, b) || a.price_paise - b.price_paise);
  else if (f.sort === "high") list.sort((a, b) => stock(a, b) || b.price_paise - a.price_paise);
  else if (f.sort === "name") list.sort((a, b) => stock(a, b) || a.name.localeCompare(b.name));
  else if (terms.length) list.sort((a, b) => stock(a, b) || relevance(b, terms) - relevance(a, terms));
  else list.sort(stock); // the sort is stable, so the shop's own order is kept
  return list;
}

function signature() {
  return state.catalog.products.map((p) => p.id + ":" + p.price_paise + ":" + p.stock).join("|");
}

// ---------------------------------------------------------------------------
// Markup
// ---------------------------------------------------------------------------
function skeleton() {
  return html`
    <div class="wrap">
      <div class="skeleton sk-board" aria-hidden="true"></div>
      <div class="shop-layout">
        <div class="rail" aria-hidden="true">${Array.from({ length: 6 }, () => html`<div class="skeleton sk-rail"></div>`)}</div>
        <div class="shop-main">${skeletonCards(8)}</div>
      </div>
    </div>`;
}

function shell() {
  return html`
    <div class="wrap">
      <div id="board-slot"></div>
      <div class="shop-layout" id="items">
        <nav class="rail" id="rail-slot" aria-label="Categories"></nav>
        <section class="shop-main" id="list-slot"></section>
      </div>
    </div>`;
}

function boardRow(product, f) {
  return html`
    <div class="board-row" data-hue="${hueOf(product)}">
      <span class="featured-media">${productMedia(product)}</span>
      <div class="row-main">
        <div class="row-line">
          <a class="row-name" href="#${itemPath(f, product.id)}" data-click="shop-open" data-id="${product.id}">${product.name}</a>
          <span class="row-price">${money(product.price_paise)}<small>/ ${product.unit}</small></span>
        </div>
        ${product.spec ? html`<small class="row-spec">${product.spec}</small>` : ""}
      </div>
      ${canBuy() ? qtySlot(product, "sm", "row-add") : ""}
    </div>`;
}

function payText(methods) {
  const short = methods.map((method) => method.replace(/ on delivery$/i, ""));
  return methods.every((method) => /on delivery$/i.test(method))
    ? short.join(" or ") + " on delivery"
    : methods.join(" or ");
}

function boardHtml(f, play) {
  const config = state.config;
  const featured = (state.catalog.featured || []).map((id) => state.products.get(id)).filter(Boolean);
  let second;
  if (!state.user) {
    second = buyerApp ? "" : html`<a class="btn btn-quiet btn-lg" href="#/signup?role=seller">Sell on ${config.site_name}</a>`;
  } else if (isBuyer()) {
    second = html`<a class="btn btn-quiet btn-lg" href="#/orders">My orders</a>`;
  } else {
    second = html`<a class="btn btn-quiet btn-lg" href="#${homePath()}">Open my dashboard</a>`;
  }
  return html`
    <section class="board${featured.length ? " has-featured" : ""}${play ? " first" : ""}" aria-labelledby="board-title">
      <div class="board-lead">
        <p class="board-promise">${icon("bolt")}<span>${config.delivery_promise}</span></p>
        <h1 class="board-title" id="board-title">${config.tagline}</h1>
        <ul class="board-facts">
          <li>${icon("truck")}<span>${config.delivery_fee_paise
            ? config.free_delivery_above_paise
              ? "Free delivery above " + money(config.free_delivery_above_paise)
              : "Delivery " + money(config.delivery_fee_paise)
            : "Free delivery on every order"}</span></li>
          <li>${icon("wallet")}<span>${payText(config.payment_methods)}</span></li>
        </ul>
        <div class="board-actions">
          <button class="btn btn-primary btn-lg" type="button" data-click="shop-scroll">Browse all items</button>
          ${second}
        </div>
      </div>
      ${featured.length ? html`
        <section class="board-featured" aria-labelledby="featured-title">
          <h2 id="featured-title">${icon("box")} ${config.board_title}</h2>
          <div class="board-rows">${featured.map((product) => boardRow(product, f))}</div>
        </section>` : ""}
    </section>`;
}

function railHtml(f) {
  const total = state.catalog.products.length;
  return html`
    <h2 class="rail-title">${icon("grid")} Categories</h2>
    <ul class="rail-list">
      <li>
        <a class="rail-item rail-all" href="#/" aria-current="${bool(!f.cat)}">
          <span class="rail-emoji">${icon("grid")}</span><span class="rail-name">All items</span><span class="rail-count">${total}</span>
        </a>
      </li>
      ${state.catalog.categories.map(
        (category) => html`
          <li>
            <a class="rail-item" href="#/?cat=${category.id}" data-hue="${category.hue}" aria-current="${bool(f.cat === category.id)}">
              <span class="rail-emoji" aria-hidden="true">${category.emoji}</span>
              <span class="rail-name">${category.name}</span><span class="rail-count">${category.count}</span>
            </a>
          </li>`
      )}
    </ul>`;
}

function flag(product) {
  if (!product.in_stock) return html`<span class="chip chip-dark product-flag">Out of stock</span>`;
  if (product.stock <= state.config.low_stock_threshold) {
    return html`<span class="chip chip-warn product-flag">Only ${product.stock} left</span>`;
  }
  return "";
}

function card(product, f) {
  return html`
    <article class="product ${product.in_stock ? "" : "soldout"}" data-hue="${hueOf(product)}">
      <a class="product-open" href="#${itemPath(f, product.id)}" data-click="shop-open" data-id="${product.id}">
        <div class="product-media">${productMedia(product)}${flag(product)}</div>
        <div class="product-body">
          <div class="product-name">${product.name}</div>
          ${product.spec ? html`<div class="product-spec">${product.spec}</div>` : ""}
        </div>
      </a>
      <div class="product-foot">
        ${priceTag(product.price_paise, product.unit)}
        ${canBuy() ? qtySlot(product, "", "qty-slot") : ""}
      </div>
    </article>`;
}

function rateRow(product, f) {
  const href = "#" + itemPath(f, product.id);
  return html`
    <div class="rc-row ${product.in_stock ? "" : "soldout"}" data-hue="${hueOf(product)}">
      <a class="rc-media" href="${href}" data-click="shop-open" data-id="${product.id}" tabindex="-1" aria-hidden="true">${productMedia(product)}</a>
      <div class="rc-main">
        <div class="leader">
          <a class="rc-name" href="${href}" data-click="shop-open" data-id="${product.id}">${product.name}</a>
          <span class="dots" aria-hidden="true"></span>
          ${priceTag(product.price_paise, product.unit, "rc-price")}
        </div>
        ${product.spec || !product.in_stock
          ? html`<span class="rc-spec">${[product.spec, product.in_stock ? "" : "Out of stock"].filter(Boolean).join(" \u00B7 ")}</span>`
          : ""}
      </div>
      ${canBuy() ? qtySlot(product, "sm", "rc-buy") : ""}
    </div>`;
}

function title(f) {
  const category = f.cat ? state.categories.get(f.cat) : null;
  if (f.q && category) return category.name + ": “" + f.q + "”";
  if (f.q) return "Results for “" + f.q + "”";
  if (category) return category.name;
  return "All items";
}

function noResults(f) {
  if (!state.catalog.products.length) {
    return emptyState({
      iconName: "store",
      title: "The shop is getting ready",
      text: "Items will appear here as soon as sellers add them.",
    });
  }
  const category = f.cat ? state.categories.get(f.cat) : null;
  return emptyState({
    iconName: "search",
    title: f.q ? "Nothing matches “" + f.q + "”" : "Nothing here yet",
    text: f.q
      ? "Check the spelling or try a shorter word."
      : (category ? category.name : "This category") + " has no items right now.",
    action: html`<a class="btn btn-primary" href="#/">Show all items</a>`,
  });
}

function listHtml(f, list, layout, shown) {
  const slice = list.slice(0, shown);
  const config = state.config;
  return html`
    ${!canBuy()
      ? html`<div class="notice notice-info shop-notice">${icon("info")}<span>You are signed in as ${state.user.role === "admin" ? "the owner" : "a seller"}, so this is the shop as buyers see it. Sign in with a buyer account to place an order.</span></div>`
      : ""}
    <div class="toolbar">
      <h2 class="toolbar-title">${title(f)}<small>${list.length} ${plural(list.length, "item")}</small></h2>
      ${list.length ? html`<div class="toolbar-tools">
        <label class="vh" for="sort">Sort items</label>
        <select class="select" id="sort" data-change="shop-sort">
          <option value="" ${f.sort === "" ? "selected" : ""}>Recommended</option>
          <option value="low" ${f.sort === "low" ? "selected" : ""}>Price: low to high</option>
          <option value="high" ${f.sort === "high" ? "selected" : ""}>Price: high to low</option>
          <option value="name" ${f.sort === "name" ? "selected" : ""}>Name: A to Z</option>
        </select>
        <div class="seg seg-sm" role="group" aria-label="Layout">
          <button type="button" data-click="shop-layout" data-layout="grid" aria-pressed="${bool(layout === "grid")}" aria-label="Cards">${icon("grid")}</button>
          <button type="button" data-click="shop-layout" data-layout="list" aria-pressed="${bool(layout === "list")}" aria-label="Price list">${icon("list")}</button>
        </div>
      </div>` : ""}
    </div>
    ${list.length
      ? layout === "grid"
        ? html`<div class="grid">${slice.map((product) => card(product, f))}</div>`
        : html`<div class="ratecard">${slice.map((product) => rateRow(product, f))}</div>`
      : noResults(f)}
    ${list.length > shown
      ? html`<div class="center more"><button class="btn btn-lg" type="button" data-click="shop-more">Show more items (${list.length - shown} left)</button></div>`
      : ""}
    ${list.length && config.delivery_fee_paise && config.free_delivery_above_paise
      ? html`<p class="shop-note">${config.delivery_promise}. Delivery is free on orders above ${money(config.free_delivery_above_paise)}.</p>`
      : ""}`;
}

// ---------------------------------------------------------------------------
// The item pop-up
// ---------------------------------------------------------------------------
function stockChip(product) {
  if (!product.in_stock) return html`<span class="chip chip-bad">Out of stock</span>`;
  if (product.stock <= state.config.low_stock_threshold) {
    return html`<span class="chip chip-warn">Only ${quantityText(product.stock, product.unit)} left</span>`;
  }
  return html`<span class="chip chip-ok chip-dot">In stock</span>`;
}

function openItem(product) {
  const category = categoryOf(product);
  openModal({
    title: category ? category.name : "Item",
    size: "wide",
    body: html`
      <div class="item-view" data-hue="${hueOf(product)}">
        <div class="item-media">${productMedia(product)}</div>
        <div class="item-info">
          <h3 class="item-name">${product.name}</h3>
          ${priceTag(product.price_paise, product.unit, "item-price")}
          <div class="cluster">${stockChip(product)}${product.spec ? html`<span class="muted">${product.spec}</span>` : ""}</div>
          ${product.description ? html`<p class="item-desc">${product.description}</p>` : ""}
          ${canBuy() ? html`<div class="item-buy">${qtySlot(product, "")}</div>` : ""}
          <p class="muted cluster">${icon("bolt")}<span>${state.config.delivery_promise}</span></p>
        </div>
      </div>`,
    onClose: () => {
      if (ignoreClose) {
        ignoreClose = false;
        return;
      }
      closeItem();
    },
  });
}

let ignoreClose = false;
let openedInApp = false;

function closeItem() {
  if (!live) return;
  if (openedInApp) {
    openedInApp = false;
    history.back();
  } else {
    navigate(shopPath(live.f), { replace: true });
  }
}

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------
export async function render(ctx) {
  setTitle("");
  mount(ctx.root, skeleton());
  try {
    await loadCatalog();
  } catch (problem) {
    mount(ctx.root, html`<div class="wrap page">${emptyState({
      iconName: "alert",
      title: "The items did not load",
      text: problem.message,
      action: html`<button class="btn btn-primary" type="button" data-click="shop-retry">Try again</button>`,
    })}</div>`);
    return {};
  }

  mount(ctx.root, shell());
  const page = {
    f: readFilters(ctx),
    layout: savedLayout(),
    shown: PAGE_SIZE,
    sig: signature(),
    boardOn: null,
    timer: 0,
  };
  live = page;
  paint(true);
  syncItem();

  const stop = subscribe((topic) => {
    if (topic === "catalog" && live === page && signature() !== page.sig) {
      page.sig = signature();
      paint(false);
    }
    if (topic === "session" && live === page) paint(false);
  });
  // Keep stock and prices fresh while the shop stays open.
  page.timer = setInterval(() => {
    if (!document.hidden) loadCatalog(true).catch(() => {});
  }, 60000);

  return {
    update(next) {
      const before = page.f;
      page.f = readFilters(next);
      const changed = before.cat !== page.f.cat || before.q !== page.f.q || before.sort !== page.f.sort;
      if (changed) {
        page.shown = PAGE_SIZE;
        paint(false);
        if (before.cat !== page.f.cat || before.q !== page.f.q) bringListIntoView();
        setTitle(page.f.cat && state.categories.get(page.f.cat) ? state.categories.get(page.f.cat).name : page.f.q ? page.f.q : "");
      }
      syncItem();
    },
    cleanup() {
      clearInterval(page.timer);
      stop();
      if (live === page) live = null;
      if ($("#modal").open && page.f.item) {
        ignoreClose = true;
        closeModal();
      }
      openedInApp = false;
    },
  };
}

function bringListIntoView() {
  const target = $(document.documentElement.classList.contains("android") ? "#list-slot" : "#items");
  if (!target) return;
  const top = target.getBoundingClientRect().top + window.scrollY - (window.innerWidth < 900 ? 116 : 84);
  if (window.scrollY > top + 4) window.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
}

/** Draw the board, the category list and the items from the current filters. */
function paint(first) {
  const page = live;
  if (!page) return;
  const f = page.f;
  const board = $("#board-slot");
  const home = !f.q && !f.cat;
  if (home) {
    const play = first && !boardPlayed;
    mount(board, boardHtml(f, play));
    if (play) boardPlayed = true;
  } else {
    mount(board, "");
  }
  mount($("#rail-slot"), railHtml(f));
  mount($("#list-slot"), listHtml(f, visibleItems(f), page.layout, page.shown));
}

/** Open or close the item pop-up to match the address. */
function syncItem() {
  const page = live;
  if (!page) return;
  const dialog = $("#modal");
  const id = page.f.item;
  if (!id) {
    openedInApp = false;
    if (dialog.open && dialog.querySelector(".item-view")) {
      ignoreClose = true;
      closeModal();
    }
    return;
  }
  const product = state.products.get(id);
  if (!product) {
    toast("That item is not available any more.", { kind: "bad" });
    navigate(shopPath(page.f), { replace: true });
    return;
  }
  if (!dialog.open || !dialog.querySelector(".item-view")) openItem(product);
  setTitle(product.name);
}

// ---------------------------------------------------------------------------
// Clicks and changes (registered once)
// ---------------------------------------------------------------------------
onClick("shop-open", (element) => {
  if (!live) return;
  openedInApp = true;
  navigate(itemPath(live.f, element.dataset.id));
});

onClick("shop-scroll", () => {
  const target = $(document.documentElement.classList.contains("android") ? "#list-slot" : "#items");
  if (target) target.scrollIntoView({ behavior: "smooth", block: "start" });
});

onClick("shop-layout", (element) => {
  if (!live) return;
  live.layout = element.dataset.layout === "list" ? "list" : "grid";
  saveLayout(live.layout);
  paint(false);
});

onClick("shop-more", () => {
  if (!live) return;
  live.shown += PAGE_SIZE;
  paint(false);
});

onChange("shop-sort", (element) => {
  if (live) navigate(shopPath(live.f, { sort: element.value }), { replace: true });
});

onClick("shop-retry", () => navigate("/"));
