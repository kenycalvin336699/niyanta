/*
  "My orders": every order the buyer has placed, newest first.
*/

import { html, mount, onClick } from "../lib/dom.js";
import { get, query } from "../lib/api.js";
import { money, quantityText, dateTime } from "../lib/format.js";
import { emptyState, statusChip } from "../lib/parts.js";
import { setTitle, toastError } from "../lib/ui.js";

const PAGE = 20;
let live = null;

function card(order) {
  const names = order.items.map((item) => item.name);
  const text = names.slice(0, 3).join(", ") + (names.length > 3 ? " and " + (names.length - 3) + " more" : "");
  return html`
    <a class="order-card" href="#/orders/${order.id}">
      <div class="cluster"><span class="order-id">Order #${order.id}</span>${statusChip(order.status)}</div>
      <p class="order-lines">${dateTime(order.created_at)} · ${quantityText(order.items.length, "item")}</p>
      <p class="order-lines muted">${text}</p>
      <div class="order-total">${money(order.total_paise)}</div>
    </a>`;
}

function paint() {
  const { root, orders, total } = live;
  if (!orders.length) {
    mount(root, html`<div class="wrap page page-narrow">${emptyState({
      iconName: "receipt",
      title: "You have not placed any orders yet",
      text: "When you order, you can follow it here until it arrives.",
      action: html`<a class="btn btn-primary" href="#/">Start shopping</a>`,
    })}</div>`);
    return;
  }
  mount(root, html`
    <div class="wrap page page-narrow">
      <div class="page-head"><h1 class="page-title">My orders</h1></div>
      <div class="order-list">${orders.map(card)}</div>
      ${orders.length < total
        ? html`<div class="center more"><button class="btn btn-lg" type="button" data-click="orders-more">Show older orders</button></div>`
        : ""}
    </div>`);
}

export async function render(ctx) {
  setTitle("My orders");
  mount(ctx.root, html`<div class="wrap page page-narrow"><div class="skeleton sk-list" aria-hidden="true"></div></div>`);
  const first = await get("/api/orders" + query({ limit: PAGE, offset: 0 }));
  live = { root: ctx.root, orders: first.orders, total: first.total };
  paint();
  return {
    cleanup() {
      live = null;
    },
  };
}

onClick("orders-more", async (button) => {
  if (!live) return;
  button.disabled = true;
  try {
    const more = await get("/api/orders" + query({ limit: PAGE, offset: live.orders.length }));
    if (!live) return;
    live.orders = live.orders.concat(more.orders);
    live.total = more.total;
    paint();
  } catch (problem) {
    button.disabled = false;
    toastError(problem);
  }
});
