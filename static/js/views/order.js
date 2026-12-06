/*
  One order: progress, items, delivery details, and what the buyer can do next
  (cancel while it is still new, order the same items again, print a slip).
*/

import { html, $, mount, onClick } from "../lib/dom.js";
import { icon } from "../lib/icons.js";
import { get, post } from "../lib/api.js";
import { state, loadCatalog, setQty, cartQty, maxQty } from "../lib/store.js";
import { money, quantityText, dateTime, statusLabel } from "../lib/format.js";
import { emptyState, statusChip, orderTimeline, orderEvents, mapAddressLink, gstRow } from "../lib/parts.js";
import { openCart } from "../lib/cartui.js";
import { busy, confirmDialog, setTitle, toast, toastError } from "../lib/ui.js";

const FINAL = ["delivered", "cancelled"];
let live = null;

function banner(order) {
  return html`
    <div class="placed-banner" role="status">
      <span class="tick">${icon("check")}</span>
      <div>
        <h2>Order placed</h2>
        <p>Thank you! ${state.config.delivery_promise}. We will confirm your order shortly.</p>
      </div>
    </div>`;
}

function itemsPanel(order) {
  return html`
    <section class="panel panel-flush">
      <div class="panel-head"><h2 class="panel-title">Items</h2></div>
      <table class="table table-stack">
        <thead><tr><th>Item</th><th class="num">Quantity</th><th class="num">Price</th><th class="num">Total</th></tr></thead>
        <tbody>
          ${order.items.map(
            (item) => html`
              <tr>
                <td data-label="Item"><strong>${item.name}</strong></td>
                <td class="num" data-label="Quantity">${quantityText(item.quantity, item.unit)}</td>
                <td class="num" data-label="Price">${money(item.price_paise)}</td>
                <td class="num" data-label="Total"><strong>${money(item.line_total_paise)}</strong></td>
              </tr>`
          )}
        </tbody>
      </table>
      <div class="totals">
        <div class="sum-row muted"><span>Items</span><span>${money(order.subtotal_paise)}</span></div>
        <div class="sum-row muted"><span>Delivery</span><span>${order.delivery_fee_paise ? money(order.delivery_fee_paise) : "Free"}</span></div>
        ${gstRow(order.gst_rate_bp, order.gst_paise)}
        <div class="sum-row sum-total"><span>Total</span><span>${money(order.total_paise)}</span></div>
      </div>
    </section>`;
}

function detailsPanel(order) {
  return html`
    <section class="panel stack">
      <h2 class="panel-title">Delivery</h2>
      <dl class="stack">
        <div class="kv"><dt>Name</dt><dd>${order.customer_name}</dd></div>
        <div class="kv"><dt>Phone</dt><dd>${order.phone}</dd></div>
        <div class="kv"><dt>Address</dt><dd class="stack stack-s"><span class="address">${order.address}</span><div>${mapAddressLink(order.address)}</div></dd></div>
        ${order.note ? html`<div class="kv"><dt>Note</dt><dd>${order.note}</dd></div>` : ""}
        <div class="kv"><dt>Payment</dt><dd>${order.payment_method}</dd></div>
      </dl>
    </section>`;
}

function slip(order) {
  return html`
    <section class="slip print-only">
      <h1>${state.config.site_name}</h1>
      <p>Order #${order.id} · ${dateTime(order.created_at)}</p>
      <p><strong>${order.customer_name}</strong> · ${order.phone}<br>${order.address}</p>
      <table class="table">
        <thead><tr><th>Item</th><th class="num">Quantity</th><th class="num">Price</th><th class="num">Total</th></tr></thead>
        <tbody>
          ${order.items.map(
            (item) => html`<tr><td>${item.name}</td><td class="num">${quantityText(item.quantity, item.unit)}</td><td class="num">${money(item.price_paise)}</td><td class="num">${money(item.line_total_paise)}</td></tr>`
          )}
        </tbody>
      </table>
      <p>Items ${money(order.subtotal_paise)} · Delivery ${order.delivery_fee_paise ? money(order.delivery_fee_paise) : "Free"}</p>
      ${order.gst_rate_bp ? html`<p>GST: ${money(order.gst_paise)}</p>` : ""}
      <p><strong>Total ${money(order.total_paise)}</strong> · ${order.payment_method}</p>
    </section>`;
}

function paint() {
  const { root, order, placed } = live;
  const cancelled = order.status === "cancelled";
  setTitle("Order #" + order.id);
  mount(root, html`
    <div class="wrap page">
      <a class="backlink no-print" href="#/orders">${icon("chevron-left")} My orders</a>
      ${placed ? banner(order) : ""}
      <div class="page-head no-print">
        <div>
          <h1 class="page-title">Order #${order.id}</h1>
          <p class="page-sub">Placed ${dateTime(order.created_at)}</p>
        </div>
        ${statusChip(order.status)}
      </div>
      <div class="stack stack-l no-print">
      <section class="panel" aria-label="Order progress">
        ${cancelled
          ? html`<div class="notice notice-bad">${icon("ban")}<span>This order was cancelled. Anything you ordered went back into stock.</span></div>`
          : orderTimeline(order)}
      </section>
      <div class="detail-grid">
        <div class="stack">
          ${itemsPanel(order)}
          <section class="panel stack"><h2 class="panel-title">History</h2>${orderEvents(order)}</section>
        </div>
        <div class="stack">
          ${detailsPanel(order)}
          <section class="panel stack">
            <h2 class="panel-title">What would you like to do?</h2>
            <div class="stack stack-s">
              <button class="btn btn-block" type="button" data-click="order-again">${icon("refresh")} Order these items again</button>
              <button class="btn btn-block" type="button" data-click="order-print">${icon("print")} Print a slip</button>
              ${order.can_cancel
                ? html`<button class="btn btn-danger btn-block" type="button" data-click="order-cancel">${icon("ban")} Cancel this order</button>`
                : ""}
            </div>
            ${order.can_cancel ? html`<p class="hint">You can cancel until the shop confirms the order.</p>` : ""}
          </section>
        </div>
      </div>
      </div>
      ${slip(order)}
    </div>`);
}

export async function render(ctx) {
  const id = Number(ctx.params.id);
  setTitle("Order");
  mount(ctx.root, html`<div class="wrap page"><div class="skeleton sk-list" aria-hidden="true"></div></div>`);
  let order;
  try {
    order = (await get("/api/orders/" + id)).order;
  } catch (problem) {
    if (problem.status !== 404) throw problem;
    mount(ctx.root, html`<div class="wrap page">${emptyState({
      iconName: "search",
      title: "We could not find that order",
      text: "It may belong to a different account.",
      action: html`<a class="btn btn-primary" href="#/orders">See my orders</a>`,
    })}</div>`);
    return {};
  }
  const page = { root: ctx.root, order, placed: ctx.query.get("placed") === "1", timer: 0 };
  live = page;
  paint();

  // Check for news while the order is still moving.
  page.timer = setInterval(async () => {
    if (document.hidden || FINAL.includes(page.order.status) || live !== page) return;
    try {
      const fresh = (await get("/api/orders/" + id)).order;
      if (live === page && fresh.status !== page.order.status) {
        page.order = fresh;
        paint();
        toast("Your order is now: " + statusLabel(fresh.status));
      }
    } catch (problem) {
      /* try again next time */
    }
  }, 20000);

  return {
    cleanup() {
      clearInterval(page.timer);
      if (live === page) live = null;
    },
  };
}

onClick("order-print", () => window.print());

onClick("order-cancel", async (button) => {
  if (!live) return;
  const sure = await confirmDialog({
    title: "Cancel this order?",
    message: "The items go back into stock. You cannot undo this.",
    confirmLabel: "Cancel order",
    cancelLabel: "Keep order",
    danger: true,
  });
  if (!sure || !live) return;
  try {
    const result = await busy(button, () => post("/api/orders/" + live.order.id + "/cancel"));
    live.order = result.order;
    live.placed = false;
    paint();
    toast("Order cancelled.");
  } catch (problem) {
    toastError(problem);
    // The shop may have confirmed it a moment ago. Show the latest state.
    try {
      live.order = (await get("/api/orders/" + live.order.id)).order;
      paint();
    } catch (ignored) {
      /* nothing more to do */
    }
  }
});

onClick("order-again", async (button) => {
  if (!live) return;
  const order = live.order;
  await busy(button, async () => {
    await loadCatalog(true);
    let added = 0;
    const missing = [];
    for (const item of order.items) {
      const product = state.products.get(item.product_id);
      if (!product || !product.in_stock) {
        missing.push(item.name);
        continue;
      }
      const room = maxQty(product.id) - cartQty(product.id);
      const take = Math.min(item.quantity, Math.max(room, 0));
      if (take > 0) {
        setQty(product.id, cartQty(product.id) + take);
        added += 1;
      }
      if (take < item.quantity) missing.push(item.name + " (only some)");
    }
    if (added) {
      toast("Added " + quantityText(added, "item") + " to your cart.");
      openCart();
    }
    if (missing.length) {
      toast("Not fully available: " + missing.slice(0, 3).join(", ") + (missing.length > 3 ? "…" : ""), { kind: "bad" });
    }
  });
});
