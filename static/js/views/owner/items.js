/*
  "Items & prices": every item from every seller. In the table the owner can
  change an item's own margin (the buyer price updates as you type), its stock
  and whether it is shown. Everything else is in the edit window.
*/

import { html, $, mount, remount, onClick, onInput, onChange, debounce } from "../../lib/dom.js";
import { icon } from "../../lib/icons.js";
import { get, patch, del } from "../../lib/api.js";
import { state } from "../../lib/store.js";
import { money, number, plural } from "../../lib/format.js";
import { buyerPrice, percentToBp } from "../../lib/pricing.js";
import { emptyState } from "../../lib/parts.js";
import { navigate } from "../../lib/router.js";
import { pageHead, searchBox, thumb, switchBox, routedModal, wholeNumber } from "../../lib/console.js";
import { itemFormConfig, itemFormOpened } from "../../lib/itemform.js";
import { busy, confirmDialog, toast, toastError } from "../../lib/ui.js";

const LIST = "/owner/items";
const PAGE = 100;
let live = null;

const SOURCE_WORDS = { product: "Own margin", category: "Category margin", global: "Shop-wide margin" };

function readFilters(ctx) {
  const show = ctx.query.get("show");
  const seller = Number(ctx.query.get("seller"));
  const cat = Number(ctx.query.get("cat"));
  return {
    q: (ctx.query.get("q") || "").trim().slice(0, 80),
    seller: Number.isInteger(seller) && seller > 0 ? seller : 0,
    cat: Number.isInteger(cat) && cat > 0 ? cat : 0,
    show: show === "low" || show === "hidden" ? show : "",
  };
}

function address(filters, change = {}) {
  const f = Object.assign({}, filters, change);
  const search = new URLSearchParams();
  if (f.q) search.set("q", f.q);
  if (f.seller) search.set("seller", String(f.seller));
  if (f.cat) search.set("cat", String(f.cat));
  if (f.show) search.set("show", f.show);
  const text = search.toString();
  return LIST + (text ? "?" + text : "");
}

const isLow = (item) => item.is_active && item.stock <= state.config.low_stock_threshold;

function visible(page) {
  const { q, seller, cat, show } = page.f;
  const needle = q.toLowerCase();
  return page.items.filter((item) => {
    if (seller && item.seller_id !== seller) return false;
    if (cat && item.category_id !== cat) return false;
    if (show === "low" && !isLow(item)) return false;
    if (show === "hidden" && item.is_active) return false;
    if (needle && !(item.name + " " + item.spec + " " + item.category_name + " " + item.seller_shop).toLowerCase().includes(needle)) return false;
    return true;
  });
}

/** The margin (in basis points) this item gets when it has no margin of its own. */
function inheritedBp(page, item) {
  const category = page.pricing.categories.find((entry) => entry.id === item.category_id);
  if (category && category.margin_percent !== null && category.margin_percent !== undefined) {
    return Math.round(category.margin_percent * 100);
  }
  return Math.round(page.pricing.global_margin_percent * 100);
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------
function shell(page) {
  const f = page.f;
  const sellers = new Map();
  for (const item of page.items) sellers.set(item.seller_id, item.seller_shop);
  return html`
    ${pageHead({
      title: "Items & prices",
      sub: "Buyers pay the seller's price plus your margin. Change an item's own margin here and watch the buyer price move.",
      actions: html`<a class="btn btn-primary" href="#${LIST}/new">${icon("plus")} Add an item</a>`,
    })}
    <div class="con-toolbar">
      ${searchBox({ id: "oit-q", value: f.q, placeholder: "Search items or sellers", input: "oit-search" })}
      <label class="vh" for="oit-seller">Seller</label>
      <select class="select" id="oit-seller" data-change="oit-seller">
        <option value="0">All sellers</option>
        ${Array.from(sellers, ([id, name]) => html`<option value="${id}" ${id === f.seller ? "selected" : ""}>${name}</option>`)}
      </select>
      <label class="vh" for="oit-cat">Category</label>
      <select class="select" id="oit-cat" data-change="oit-category">
        <option value="0">All categories</option>
        ${page.pricing.categories.map((category) => html`<option value="${category.id}" ${category.id === f.cat ? "selected" : ""}>${category.emoji} ${category.name}</option>`)}
      </select>
    </div>
    <div class="pills" id="oit-pills"></div>
    <div id="oit-list"></div>`;
}

function pills(page) {
  const f = page.f;
  const low = page.items.filter(isLow).length;
  const hidden = page.items.filter((item) => !item.is_active).length;
  const pill = (show, label, count, attn) => html`
    <a class="pill ${attn && count ? "pill-attn" : ""}" href="#${address(f, { show })}" aria-current="${String(f.show === show)}">${label} <small>${number(count)}</small></a>`;
  return html`${pill("", "All", page.items.length, false)}${pill("low", "Low stock", low, true)}${pill("hidden", "Hidden", hidden, false)}`;
}

function row(item) {
  const own = item.margin_override_percent !== null && item.margin_override_percent !== undefined;
  return html`
    <tr class="${item.is_active ? "" : "is-off"}" data-row="${item.id}">
      <td class="cell-first" data-label="">
        <div class="cell-lead">
          ${thumb(item)}
          <span class="cell-name">
            <strong>${item.name}</strong>
            <span>${item.seller_is_owner ? "The shop itself" : item.seller_shop}${!item.seller_is_owner && !item.seller_active ? html` · <b class="num-hot">Blocked</b>` : ""}</span>
            <span>${item.category_emoji} ${item.category_name}${item.spec ? " · " + item.spec : ""}</span>
          </span>
        </div>
      </td>
      <td class="num" data-label="Seller gets"><span class="nowrap">${money(item.seller_price_paise)} <span class="muted">/ ${item.unit}</span></span></td>
      <td class="num" data-label="Margin">
        <span class="cell-margin">
          <span class="cell-pct">
            <input class="input input-sm cell-input" inputmode="decimal" value="${own ? item.margin_override_percent : ""}" placeholder="${item.margin_percent}" data-input="oit-preview" data-change="oit-margin" data-id="${item.id}" aria-label="Margin for ${item.name}, in percent. Empty means ${SOURCE_WORDS[item.margin_source === "product" ? "category" : item.margin_source].toLowerCase()}">
          </span>
          <small class="example" data-source>${SOURCE_WORDS[item.margin_source] || ""}</small>
        </span>
      </td>
      <td class="num" data-label="Buyers pay" data-fold-summary="${money(item.buyer_price_paise)} · ${number(item.stock)} in stock">
        <span class="cell-two">
          <strong data-calc="buyer">${money(item.buyer_price_paise)}</strong>
          <small class="example">you earn <span data-calc="profit">${money(item.profit_paise)}</span></small>
        </span>
      </td>
      <td class="num" data-label="In stock">
        <span class="cell-two">
          <input class="input input-sm cell-input" type="number" inputmode="numeric" min="0" max="1000000" value="${item.stock}" data-change="oit-stock" data-id="${item.id}" aria-label="Stock of ${item.name}">
          ${isLow(item) ? html`<span class="chip ${item.stock === 0 ? "chip-bad" : "chip-warn"}">${item.stock === 0 ? "Out of stock" : "Running low"}</span>` : ""}
        </span>
      </td>
      <td data-label="Shown in the shop">${switchBox({ checked: item.is_active, label: "Show " + item.name + " in the shop", change: "oit-active", id: item.id, quiet: true })}</td>
      <td class="fit" data-label="">
        <div class="row-actions">
          <a class="btn btn-sm" href="#${LIST}/${item.id}" data-click="oit-open" data-id="${item.id}">${icon("edit")} Edit</a>
          <button class="btn btn-sm btn-ghost btn-icon" type="button" data-click="oit-delete" data-id="${item.id}" aria-label="Delete ${item.name}">${icon("trash")}</button>
        </div>
      </td>
    </tr>`;
}

function paintList(page) {
  const f = page.f;
  const rows = visible(page);
  const slot = $("#oit-list");
  mount($("#oit-pills"), pills(page));
  if (!page.items.length) {
    remount(slot, emptyState({
      iconName: "box",
      title: "There are no items yet",
      text: "Add an item yourself, or wait for sellers to add theirs.",
      action: html`<a class="btn btn-primary" href="#${LIST}/new">${icon("plus")} Add an item</a>`,
    }));
    return;
  }
  if (!rows.length) {
    remount(slot, emptyState({
      iconName: "search",
      title: "No items match",
      text: "Try a different word or clear the filters.",
      action: f.q || f.seller || f.cat || f.show ? html`<a class="btn" href="#${LIST}">Clear filters</a>` : "",
    }));
    return;
  }
  const shown = rows.slice(0, page.shown);
  remount(slot, html`
    <div class="table-wrap">
      <table data-android-fold class="table table-stack table-dense">
        <thead>
          <tr>
            <th>Item</th><th class="num">Seller gets</th><th class="num">Margin</th><th class="num">Buyers pay</th>
            <th class="num">In stock</th><th>Shown</th><th class="fit"><span class="vh">Actions</span></th>
          </tr>
        </thead>
        <tbody>${shown.map(row)}</tbody>
      </table>
    </div>
    <p class="list-foot muted">
      Showing ${number(shown.length)} of ${number(rows.length)} ${plural(rows.length, "item")}.
      ${shown.length < rows.length ? html`<button class="btn btn-sm" type="button" data-click="oit-more">Show more</button>` : ""}
    </p>`);
}

// ---------------------------------------------------------------------------
// The add / edit window
// ---------------------------------------------------------------------------
function formOptions(page, product) {
  return {
    role: "admin",
    product,
    categories: page.pricing.categories,
    sellers: page.sellers.map((seller) => ({ id: seller.id, name: seller.is_owner ? seller.name + " (the shop)" : seller.name })),
    pricing: page.pricing,
    onSaved: (item) => saved(page, item),
  };
}

function sync(page) {
  const id = page.ctx.params.id;
  if (!id) {
    page.routed.hide();
    return;
  }
  if (id === "new") {
    if (page.routed.isShowing("new")) return;
    page.routed.show("new", itemFormConfig(formOptions(page, null)));
    itemFormOpened();
    return;
  }
  const item = page.items.find((entry) => entry.id === Number(id));
  if (!item) {
    toast("We could not find that item.", { kind: "bad" });
    navigate(LIST, { replace: true });
    return;
  }
  if (page.routed.isShowing("item-" + item.id)) return;
  page.routed.show("item-" + item.id, itemFormConfig(formOptions(page, item)));
  itemFormOpened();
}

function saved(page, item) {
  const at = page.items.findIndex((entry) => entry.id === item.id);
  if (at === -1) page.items.push(item);
  else page.items[at] = item;
  page.items.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  if (live === page) paintList(page);
}

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------
async function loadAll() {
  const [products, pricing] = await Promise.all([get("/api/admin/products"), get("/api/admin/pricing")]);
  return { items: products.products, sellers: products.sellers, pricing };
}

export async function render(box, ctx, shell_) {
  const data = await loadAll();
  const page = {
    box,
    shell: shell_,
    ctx,
    items: data.items,
    sellers: data.sellers,
    pricing: data.pricing,
    f: readFilters(ctx),
    shown: PAGE,
    routed: routedModal(LIST),
  };
  live = page;
  mount(box, shell(page));
  paintList(page);
  sync(page);

  return {
    update(next) {
      page.ctx = next;
      const before = page.f;
      page.f = readFilters(next);
      if (before.q !== page.f.q || before.seller !== page.f.seller || before.cat !== page.f.cat || before.show !== page.f.show) {
        page.shown = PAGE;
        const search = $("#oit-q");
        if (search && document.activeElement !== search) search.value = page.f.q;
        const seller = $("#oit-seller");
        if (seller) seller.value = String(page.f.seller);
        const category = $("#oit-cat");
        if (category) category.value = String(page.f.cat);
        paintList(page);
      }
      sync(page);
    },
    async refresh() {
      if (live !== page) return;
      try {
        const fresh = await loadAll();
        page.items = fresh.items;
        page.sellers = fresh.sellers;
        page.pricing = fresh.pricing;
        if (live === page) paintList(page);
      } catch (problem) {
        /* The next check will try again. */
      }
    },
    cleanup() {
      page.routed.hide();
      if (live === page) live = null;
    },
  };
}

// ---------------------------------------------------------------------------
// Clicks and changes
// ---------------------------------------------------------------------------
const typeSearch = debounce((input) => {
  if (live) navigate(address(live.f, { q: input.value.trim() }), { replace: true });
}, 260);

onInput("oit-search", (input) => typeSearch(input));
onChange("oit-seller", (select) => {
  if (live) navigate(address(live.f, { seller: Number(select.value) || 0 }));
});
onChange("oit-category", (select) => {
  if (live) navigate(address(live.f, { cat: Number(select.value) || 0 }));
});

onClick("oit-more", () => {
  if (!live) return;
  live.shown += PAGE;
  paintList(live);
});

onClick("oit-open", (link) => {
  if (!live) return;
  live.routed.arrived();
  navigate(LIST + "/" + link.dataset.id);
});

const findItem = (page, element) => page.items.find((entry) => entry.id === Number(element.dataset.id));

/** While the owner types a margin, show the buyer price and margin it would give. */
onInput("oit-preview", (input) => {
  const page = live;
  if (!page) return;
  const item = findItem(page, input);
  const rowElement = input.closest("tr");
  if (!item || !rowElement) return;
  const text = input.value.trim();
  const bp = text === "" ? inheritedBp(page, item) : percentToBp(text);
  if (bp === null) {
    input.setAttribute("aria-invalid", "true");
    return;
  }
  input.removeAttribute("aria-invalid");
  const buyer = buyerPrice(item.seller_price_paise, bp, page.pricing.round_up);
  $('[data-calc="buyer"]', rowElement).textContent = money(buyer);
  $('[data-calc="profit"]', rowElement).textContent = money(buyer - item.seller_price_paise);
  const source = $("[data-source]", rowElement);
  if (source) {
    const category = page.pricing.categories.find((entry) => entry.id === item.category_id);
    const inherited = category && category.margin_percent !== null && category.margin_percent !== undefined ? "category" : "global";
    source.textContent = SOURCE_WORDS[text === "" ? inherited : "product"];
  }
});

onChange("oit-margin", async (input) => {
  const page = live;
  if (!page) return;
  const item = findItem(page, input);
  if (!item) return;
  const text = input.value.trim();
  const before = item.margin_override_percent === null || item.margin_override_percent === undefined ? "" : String(item.margin_override_percent);
  if (text !== "" && percentToBp(text) === null) {
    toast("The margin must be a number from 0 to 200, like 12 or 12.5.", { kind: "bad" });
    paintList(page);
    return;
  }
  if (text === before || (text !== "" && Number(text) === item.margin_override_percent)) {
    paintList(page);
    return;
  }
  try {
    const result = await patch("/api/admin/products/" + item.id, { margin_percent: text });
    Object.assign(item, result.product);
    toast(text === "" ? "Margin cleared. " + item.name + " uses the " + (item.margin_source === "category" ? "category" : "shop-wide") + " margin." : "Margin saved.");
  } catch (problem) {
    toastError(problem);
  }
  if (live === page) paintList(page);
});

onChange("oit-stock", async (input) => {
  const page = live;
  if (!page) return;
  const item = findItem(page, input);
  if (!item) return;
  const stock = wholeNumber(input.value, 0, 1000000);
  if (stock === null) {
    toast("Stock must be a whole number from 0 to 1,000,000.", { kind: "bad" });
    input.value = String(item.stock);
    return;
  }
  if (stock === item.stock) return;
  try {
    const result = await patch("/api/admin/products/" + item.id, { stock });
    Object.assign(item, result.product);
    toast("Stock saved.");
  } catch (problem) {
    toastError(problem);
  }
  if (live === page) {
    paintList(page);
    page.shell.refreshBadges();
  }
});

onChange("oit-active", async (input) => {
  const page = live;
  if (!page) return;
  const item = findItem(page, input);
  if (!item) return;
  try {
    const result = await patch("/api/admin/products/" + item.id, { is_active: input.checked });
    Object.assign(item, result.product);
    toast(item.is_active ? "Now shown in the shop." : "Hidden from the shop.");
  } catch (problem) {
    toastError(problem);
  }
  if (live === page) paintList(page);
});

onClick("oit-delete", async (button) => {
  const page = live;
  if (!page) return;
  const item = findItem(page, button);
  if (!item) return;
  const sure = await confirmDialog({
    title: "Delete this item?",
    message: "“" + item.name + "” from " + item.seller_shop + " will be removed for good. If it has been ordered before, hide it instead.",
    confirmLabel: "Delete item",
    danger: true,
  });
  if (!sure || live !== page) return;
  try {
    await busy(button, () => del("/api/admin/products/" + item.id));
    page.items = page.items.filter((entry) => entry.id !== item.id);
    toast("Item deleted.");
    if (live === page) paintList(page);
  } catch (problem) {
    toastError(problem);
  }
});
