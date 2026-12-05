/*
  Everything about the cart on screen: the Add button and quantity stepper that
  appear on every item, the cart drawer, the bar at the bottom of phones and the
  number on the cart button.
*/

import { html, $, $$, onClick, onChange, remount } from "./dom.js";
import { icon } from "./icons.js";
import { money, quantityText } from "./format.js";
import {
  state, canBuy, cartQty, maxQty, setQty, addToCart, cartSummary, cartLineCount, subscribe, loadCatalog, hueOf,
} from "./store.js";
import { productMedia, emptyState, freeDelivery, totalsRows } from "./parts.js";
import { showDialog, closeDialog, toast } from "./ui.js";
import { currentKey, navigate } from "./router.js";

// ---------------------------------------------------------------------------
// The Add button / stepper. size is "" (normal) or "sm" (compact).
// ---------------------------------------------------------------------------
export function qtyControl(product, size = "") {
  if (!canBuy()) return "";
  if (!product.in_stock) {
    return html`<button class="btn ${size ? "btn-sm" : ""}" type="button" disabled>Out of stock</button>`;
  }
  const qty = cartQty(product.id);
  if (!qty) {
    return html`<button class="btn btn-primary ${size ? "btn-sm" : ""}" type="button" data-click="add" data-id="${product.id}"
      aria-label="Add ${product.name} to cart">${icon("plus")}<span>Add</span></button>`;
  }
  return html`
    <div class="stepper ${size ? "stepper-sm" : ""}" role="group" aria-label="Quantity of ${product.name}">
      <button type="button" data-click="dec" data-id="${product.id}" aria-label="One less ${product.name}">${icon("minus")}</button>
      <input type="text" inputmode="numeric" autocomplete="off" value="${qty}" data-change="qty" data-id="${product.id}"
        aria-label="Quantity of ${product.name}">
      <button type="button" data-click="inc" data-id="${product.id}" aria-label="One more ${product.name}"
        ${qty >= maxQty(product.id) ? "disabled" : ""}>${icon("plus")}</button>
    </div>`;
}

/** A holder that keeps itself up to date: <div data-slot="12" data-size="sm"> */
export function qtySlot(product, size = "", extraClass = "") {
  return html`<div class="${extraClass}" data-slot="${product.id}" data-size="${size}">${qtyControl(product, size)}</div>`;
}

function refreshSlot(slot, product) {
  const qty = cartQty(product.id);
  const stepperInput = $("input[data-change='qty']", slot);
  // Same kind of control as before: only change the numbers, so the cursor stays put.
  if (stepperInput && qty > 0 && product.in_stock) {
    if (stepperInput.value !== String(qty)) stepperInput.value = String(qty);
    const more = $("[data-click='inc']", slot);
    if (more) more.disabled = qty >= maxQty(product.id);
    return;
  }
  const active = document.activeElement;
  const had = slot.contains(active) ? active.getAttribute("data-click") : null;
  slot.innerHTML = String(qtyControl(product, slot.getAttribute("data-size") || ""));
  if (had) {
    const target =
      had === "add" ? $("[data-click='inc']", slot) : $("[data-click='" + had + "']", slot) || $("[data-click='add']", slot);
    if (target) target.focus({ preventScroll: true });
  }
}

export function syncSlots(scope = document) {
  for (const slot of $$("[data-slot]", scope)) {
    const product = state.products.get(Number(slot.getAttribute("data-slot")));
    if (product) refreshSlot(slot, product);
  }
}

// ---------------------------------------------------------------------------
// Header button and phone bar
// ---------------------------------------------------------------------------
let lastCount = 0;

function updateBadge() {
  const count = cartLineCount();
  for (const badge of $$("[data-cart-count]")) {
    badge.textContent = String(count);
    badge.hidden = count === 0;
    if (count > lastCount) {
      badge.classList.remove("bump");
      void badge.offsetWidth;
      badge.classList.add("bump");
    }
  }
  lastCount = count;
}

export function updateCartbar() {
  const bar = $("#cartbar");
  if (!bar) return;
  const summary = cartSummary();
  const hiddenOn = ["checkout", "auth", "account"].includes(currentKey());
  const drawerOpen = $("#cart-drawer").open;
  const show = canBuy() && summary.lines.length > 0 && !hiddenOn && !drawerOpen;
  bar.hidden = !show;
  if (!show) return;
  bar.innerHTML = String(html`
    <button class="btn btn-primary btn-lg" type="button" data-click="open-cart">
      <span class="cluster">${icon("cart")}<strong>${quantityText(summary.lines.length, "item")}</strong></span>
      <span class="cluster"><strong>${money(summary.subtotal)}</strong><span>View cart</span>${icon("chevron-right")}</span>
    </button>`);
}

// ---------------------------------------------------------------------------
// The drawer
// ---------------------------------------------------------------------------
function cartLine(line) {
  const { product, qty } = line;
  const unitPrice = money(product.price_paise) + " / " + product.unit;
  return html`
    <li class="cart-line" data-hue="${hueOf(product)}">
      <div class="cl-media">${productMedia(product)}</div>
      <div>
        <div class="cl-name">${product.name}</div>
        <div class="cl-spec">${[product.spec, unitPrice].filter(Boolean).join(" · ")}</div>
      </div>
      <div class="cl-total">${money(line.total_paise)}</div>
      <div class="cl-controls">
        ${qtySlot(product, "sm")}
        ${qty >= maxQty(product.id) ? html`<span class="cl-unit">That is all we have</span>` : ""}
        <button class="btn btn-ghost btn-sm btn-icon cl-remove" type="button" data-click="remove" data-id="${product.id}"
          aria-label="Remove ${product.name}">${icon("trash")}</button>
      </div>
    </li>`;
}

function drawerContent() {
  const summary = cartSummary();
  const head = html`
    <div class="dialog-head">
      <h2 class="dialog-title">Your cart</h2>
      <button class="btn btn-ghost btn-icon" type="button" data-click="close-cart" aria-label="Close cart">${icon("x")}</button>
    </div>`;
  if (!summary.lines.length) {
    return html`${head}
      <div class="dialog-body">${emptyState({
        iconName: "cart",
        title: "Your cart is empty",
        text: "Add a few items and they will show up here.",
        action: html`<button class="btn btn-primary" type="button" data-click="close-cart">Browse items</button>`,
      })}</div>`;
  }
  return html`${head}
    <div class="dialog-body"><ul class="cart-lines">${summary.lines.map(cartLine)}</ul></div>
    <div class="cart-foot">
      ${freeDelivery(summary)}
      ${totalsRows(summary)}
      <a class="btn btn-primary btn-lg btn-block" href="#/checkout" data-click="go-checkout">Go to checkout ${icon("arrow-right")}</a>
      <p class="muted center cluster"><span class="cluster">${icon("bolt")}${state.config.delivery_promise}</span></p>
    </div>`;
}

export function renderDrawer() {
  const drawer = $("#cart-drawer");
  if (drawer.open) remount(drawer, drawerContent());
}

export function openCart() {
  if (!canBuy()) return;
  const drawer = $("#cart-drawer");
  drawer.innerHTML = String(drawerContent());
  showDialog(drawer);
  updateCartbar();
  // Stock may have changed since the page opened; check quietly.
  loadCatalog(true).catch(() => {});
}

export function closeCart() {
  closeDialog($("#cart-drawer"));
}

// ---------------------------------------------------------------------------
// Keeping everything in step with the cart
// ---------------------------------------------------------------------------
let scheduled = false;

function refreshAll() {
  scheduled = false;
  updateBadge();
  updateCartbar();
  syncSlots(document);
  renderDrawer();
}

function schedule() {
  // Wait one tick so a Tab key press can finish moving the focus first.
  if (scheduled) return;
  scheduled = true;
  setTimeout(refreshAll, 0);
}

function say(result, product) {
  if (result.clamped) {
    toast(
      result.limit > 0
        ? "Only " + quantityText(result.limit, product.unit) + " of " + product.name + " in stock."
        : product.name + " is out of stock.",
      { kind: "bad" }
    );
  }
}

export function startCartUi() {
  onClick("add", (el) => {
    const product = state.products.get(Number(el.dataset.id));
    if (product) say(addToCart(product.id, 1), product);
  });
  onClick("inc", (el) => {
    const product = state.products.get(Number(el.dataset.id));
    if (product) say(addToCart(product.id, 1), product);
  });
  onClick("dec", (el) => {
    const id = Number(el.dataset.id);
    setQty(id, cartQty(id) - 1);
  });
  onChange("qty", (el) => {
    const id = Number(el.dataset.id);
    const product = state.products.get(id);
    const typed = parseInt(String(el.value).replace(/[^\d]/g, ""), 10);
    const result = setQty(id, Number.isNaN(typed) ? 0 : typed);
    if (product) say(result, product);
    // Show the number that was really kept, even if nothing else changed.
    el.value = String(result.qty || "");
  });
  onClick("remove", (el) => {
    const id = Number(el.dataset.id);
    const product = state.products.get(id);
    const before = cartQty(id);
    setQty(id, 0);
    if (product) {
      toast("Removed " + product.name, { action: { label: "Undo", run: () => setQty(id, before) } });
    }
  });
  onClick("open-cart", openCart);
  onClick("close-cart", closeCart);
  onClick("go-checkout", () => {
    closeCart();
    navigate("/checkout");
  });

  const drawer = $("#cart-drawer");
  drawer.addEventListener("close", updateCartbar);
  subscribe((topic) => {
    if (topic === "cart" || topic === "catalog" || topic === "session") schedule();
    if (topic === "route") updateCartbar();
  });
  updateBadge();
}
