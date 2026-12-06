/*
  "My items": the seller's own list. Stock and show/hide can be changed in the
  table; everything else (name, price, photo...) is in the edit window.
*/

import { html, $, mount, remount, onClick, onInput, onChange, debounce } from "../../lib/dom.js";
import { icon } from "../../lib/icons.js";
import { get, patch, del } from "../../lib/api.js";
import { state, loadCatalog } from "../../lib/store.js";
import { money, number, plural } from "../../lib/format.js";
import { emptyState } from "../../lib/parts.js";
import { navigate } from "../../lib/router.js";
import { pageHead, searchBox, thumb, switchBox, routedModal, wholeNumber } from "../../lib/console.js";
import { itemFormConfig, itemFormOpened } from "../../lib/itemform.js";
import { busy, confirmDialog, toast, toastError } from "../../lib/ui.js";

const LIST = "/seller/items";
const PAGE = 100;
let live = null;

function readFilters(ctx) {
  const show = ctx.query.get("show");
  const cat = Number(ctx.query.get("cat"));
  return {
    q: (ctx.query.get("q") || "").trim().slice(0, 80),
    cat: Number.isInteger(cat) && cat > 0 ? cat : 0,
    show: show === "low" || show === "hidden" ? show : "",
  };
}

function address(filters, change = {}) {
  const f = Object.assign({}, filters, change);
  const search = new URLSearchParams();
  if (f.q) search.set("q", f.q);
  if (f.cat) search.set("cat", String(f.cat));
  if (f.show) search.set("show", f.show);
  const text = search.toString();
  return LIST + (text ? "?" + text : "");
}

const isLow = (item) => item.is_active && item.stock <= state.config.low_stock_threshold;

function visible(page) {
  const { q, cat, show } = page.f;
  const needle = q.toLowerCase();
  return page.items.filter((item) => {
    if (cat && item.category_id !== cat) return false;
    if (show === "low" && !isLow(item)) return false;
    if (show === "hidden" && item.is_active) return false;
    if (needle && !(item.name + " " + item.spec + " " + item.category_name).toLowerCase().includes(needle)) return false;
    return true;
  });
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------
function shell(page) {
  const f = page.f;
  return html`
    ${pageHead({
      title: "My items",
      sub: "What you sell. Buyers see an item once it is shown and in stock.",
      actions: html`<a class="btn btn-primary" href="#/seller/items/new">${icon("plus")} Add an item</a>`,
    })}
    <div class="con-toolbar">
      ${searchBox({ id: "sit-q", value: f.q, placeholder: "Search your items", input: "sit-search" })}
      <label class="vh" for="sit-cat">Category</label>
      <select class="select" id="sit-cat" data-change="sit-category">
        <option value="0">All categories</option>
        ${state.catalog.categories.map((category) => html`<option value="${category.id}" ${category.id === f.cat ? "selected" : ""}>${category.emoji} ${category.name}</option>`)}
      </select>
      <div class="pills" id="sit-pills"></div>
    </div>
    <div id="sit-list"></div>`;
}

function pills(page) {
  const f = page.f;
  const all = page.items.length;
  const low = page.items.filter(isLow).length;
  const hidden = page.items.filter((item) => !item.is_active).length;
  const pill = (show, label, count, attn) => html`
    <a class="pill ${attn && count ? "pill-attn" : ""}" href="#${address(f, { show })}" aria-current="${String(f.show === show)}">${label} <small>${number(count)}</small></a>`;
  return html`${pill("", "All", all, false)}${pill("low", "Low stock", low, true)}${pill("hidden", "Hidden", hidden, false)}`;
}

function row(item) {
  const low = isLow(item);
  return html`
    <tr class="${item.is_active ? "" : "is-off"}">
      <td class="cell-first" data-label="">
        <div class="cell-lead">
          ${thumb(item)}
          <span class="cell-name">
            <strong>${item.name}</strong>
            <span>${item.category_emoji} ${item.category_name}${item.spec ? " · " + item.spec : ""}</span>
          </span>
        </div>
      </td>
      <td class="num" data-label="Your price" data-fold-summary="${money(item.price_paise)} · ${number(item.stock)} in stock"><span class="nowrap"><strong>${money(item.price_paise)}</strong> <span class="muted">/ ${item.unit}</span></span></td>
      <td class="num" data-label="In stock">
        <span class="cluster stock-cell">
          ${low ? html`<span class="chip ${item.stock === 0 ? "chip-bad" : "chip-warn"}">${item.stock === 0 ? "Out" : "Low"}</span>` : ""}
          <input class="input input-sm cell-input" type="number" inputmode="numeric" min="0" max="1000000" value="${item.stock}" data-change="sit-stock" data-id="${item.id}" aria-label="Stock of ${item.name}">
        </span>
      </td>
      <td data-label="In the shop">${switchBox({ checked: item.is_active, label: "Show " + item.name + " in the shop", change: "sit-active", id: item.id, quiet: true })}</td>
      <td class="fit" data-label="">
        <div class="row-actions">
          <a class="btn btn-sm" href="#${LIST}/${item.id}" data-click="sit-open" data-id="${item.id}">${icon("edit")} Edit</a>
          <button class="btn btn-sm btn-ghost btn-icon" type="button" data-click="sit-delete" data-id="${item.id}" aria-label="Delete ${item.name}">${icon("trash")}</button>
        </div>
      </td>
    </tr>`;
}

function paintList(page) {
  const slot = $("#sit-list");
  const f = page.f;
  const rows = visible(page);
  mount($("#sit-pills"), pills(page));
  if (!page.items.length) {
    remount(slot, emptyState({
      iconName: "box",
      title: "You have not added any items yet",
      text: "Add your first one. It appears in the shop as soon as it is shown and in stock.",
      action: html`<a class="btn btn-primary" href="#${LIST}/new">${icon("plus")} Add an item</a>`,
    }));
    return;
  }
  if (!rows.length) {
    remount(slot, emptyState({
      iconName: "search",
      title: "No items match",
      text: "Try a different word or clear the filters.",
      action: f.q || f.cat || f.show ? html`<a class="btn" href="#${LIST}">Clear filters</a>` : "",
    }));
    return;
  }
  const shown = rows.slice(0, page.shown);
  remount(slot, html`
    <div class="table-wrap">
      <table data-android-fold class="table table-stack">
        <thead><tr><th>Item</th><th class="num">Your price</th><th class="num">In stock</th><th>In the shop</th><th class="fit"><span class="vh">Actions</span></th></tr></thead>
        <tbody>${shown.map(row)}</tbody>
      </table>
    </div>
    <p class="list-foot muted">
      Showing ${number(shown.length)} of ${number(rows.length)} ${plural(rows.length, "item")}.
      ${shown.length < rows.length ? html`<button class="btn btn-sm" type="button" data-click="sit-more">Show more</button>` : ""}
    </p>`);
}

// ---------------------------------------------------------------------------
// The add / edit window
// ---------------------------------------------------------------------------
function sync(page) {
  const id = page.ctx.params.id;
  if (!id) {
    page.routed.hide();
    return;
  }
  if (id === "new") {
    if (page.routed.isShowing("new")) return;
    page.routed.show("new", itemFormConfig({ role: "seller", categories: state.catalog.categories, onSaved: (item) => saved(page, item) }));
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
  page.routed.show("item-" + item.id, itemFormConfig({ role: "seller", product: item, categories: state.catalog.categories, onSaved: (changed) => saved(page, changed) }));
  itemFormOpened();
}

function saved(page, item) {
  const at = page.items.findIndex((entry) => entry.id === item.id);
  if (at === -1) page.items.push(item);
  else page.items[at] = item;
  page.items.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  if (live === page) paintList(page);
  page.shell.refreshBadges();
}

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------
export async function render(box, ctx, shell_) {
  const [products] = await Promise.all([get("/api/seller/products"), loadCatalog()]);
  const page = {
    box,
    shell: shell_,
    ctx,
    items: products.products,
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
      if (before.q !== page.f.q || before.cat !== page.f.cat || before.show !== page.f.show) {
        page.shown = PAGE;
        const search = $("#sit-q");
        if (search && document.activeElement !== search) search.value = page.f.q;
        const select = $("#sit-cat");
        if (select) select.value = String(page.f.cat);
        paintList(page);
      }
      sync(page);
    },
    async refresh() {
      if (live !== page) return;
      try {
        page.items = (await get("/api/seller/products")).products;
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

onInput("sit-search", (input) => typeSearch(input));

onChange("sit-category", (select) => {
  if (live) navigate(address(live.f, { cat: Number(select.value) || 0 }));
});

onClick("sit-more", () => {
  if (!live) return;
  live.shown += PAGE;
  paintList(live);
});

onClick("sit-open", (link) => {
  if (!live) return;
  live.routed.arrived();
  navigate(LIST + "/" + link.dataset.id);
});

onChange("sit-stock", async (input) => {
  const page = live;
  if (!page) return;
  const item = page.items.find((entry) => entry.id === Number(input.dataset.id));
  if (!item) return;
  const stock = wholeNumber(input.value, 0, 1000000);
  if (stock === null) {
    toast("Stock must be a whole number from 0 to 1,000,000.", { kind: "bad" });
    input.value = String(item.stock);
    return;
  }
  if (stock === item.stock) return;
  try {
    const result = await patch("/api/seller/products/" + item.id, { stock });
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

onChange("sit-active", async (input) => {
  const page = live;
  if (!page) return;
  const item = page.items.find((entry) => entry.id === Number(input.dataset.id));
  if (!item) return;
  try {
    const result = await patch("/api/seller/products/" + item.id, { is_active: input.checked });
    Object.assign(item, result.product);
    toast(item.is_active ? "Now shown in the shop." : "Hidden from the shop.");
  } catch (problem) {
    toastError(problem);
  }
  if (live === page) paintList(page);
});

onClick("sit-delete", async (button) => {
  const page = live;
  if (!page) return;
  const item = page.items.find((entry) => entry.id === Number(button.dataset.id));
  if (!item) return;
  const sure = await confirmDialog({
    title: "Delete this item?",
    message: "“" + item.name + "” will be removed for good. If it has been ordered before you can only hide it.",
    confirmLabel: "Delete item",
    danger: true,
  });
  if (!sure || live !== page) return;
  try {
    await busy(button, () => del("/api/seller/products/" + item.id));
    page.items = page.items.filter((entry) => entry.id !== item.id);
    toast("Item deleted.");
    if (live === page) paintList(page);
  } catch (problem) {
    toastError(problem);
  }
});
