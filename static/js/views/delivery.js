import { html, mount, onClick } from "../lib/dom.js";
import { get, post } from "../lib/api.js";
import { icon } from "../lib/icons.js";
import { money } from "../lib/format.js";
import { emptyState, statusChip, mapAddressLink } from "../lib/parts.js";
import { busy, setTitle, toast, toastError } from "../lib/ui.js";

const endpoint = "/api/delivery/orders";
let active = null;

function deliveryCard(order) {
  const next = order.status === "confirmed" ? "out_for_delivery" : "delivered";
  return html`
    <article class="panel stack">
      <div class="spread"><h2 class="panel-title">Order #${order.id}</h2>${statusChip(order.status)}</div>
      <dl class="stack stack-s">
        <div class="kv"><dt>Customer</dt><dd>${order.customer_name}</dd></div>
        <div class="kv"><dt>Phone</dt><dd><a href="tel:${order.phone}">${order.phone}</a></dd></div>
        <div class="kv"><dt>Address</dt><dd class="stack stack-s"><span class="address">${order.address}</span><div>${mapAddressLink(order.address, { directions: true })}</div></dd></div>
        ${order.note ? html`<div class="kv"><dt>Delivery note</dt><dd class="address">${order.note}</dd></div>` : ""}
        <div class="kv"><dt>Payment</dt><dd>${order.payment_method} · ${money(order.total_paise)}</dd></div>
      </dl>
      <button class="btn btn-primary" type="button" data-click="delivery-advance" data-id="${order.id}" data-status="${next}">
        ${icon(next === "delivered" ? "check" : "truck")}
        ${next === "delivered" ? "Mark delivered" : "Start delivery"}
      </button>
    </article>`;
}

async function refresh(page) {
  const ticket = ++page.ticket;
  const { orders } = await get(endpoint);
  if (active !== page || ticket !== page.ticket) return;
  page.orders = orders;
  paint(page);
}

function paint(page) {
  mount(page.root, html`
    <div class="wrap page">
      <div class="page-head">
        <h1 class="page-title">My deliveries</h1>
        <button class="btn btn-sm" type="button" data-click="delivery-refresh">Refresh</button>
      </div>
      ${page.orders.length
        ? html`<div class="cols-2">${page.orders.map(deliveryCard)}</div>`
        : emptyState({ iconName: "truck", title: "No active deliveries", text: "Orders appear here when the owner assigns them to you." })}
    </div>`);
}

export async function render(ctx) {
  const page = { root: ctx.root, orders: [], ticket: 0 };
  active = page;
  setTitle("My deliveries");
  try {
    await refresh(page);
  } catch (problem) {
    if (active === page) active = null;
    throw problem;
  }
  return { cleanup() { if (active === page) active = null; } };
}

onClick("delivery-refresh", async (button) => {
  if (!active) return;
  try {
    await busy(button, () => refresh(active));
  } catch (problem) {
    toastError(problem);
  }
});

onClick("delivery-advance", async (button) => {
  const page = active;
  if (!page) return;
  try {
    const result = await busy(button, () => post(endpoint + "/" + button.dataset.id + "/advance", {
      status: button.dataset.status,
    }));
    if (!result || active !== page) return;
    toast(result.status === "delivered" ? "Order marked delivered." : "Delivery started.");
    await refresh(page);
  } catch (problem) {
    toastError(problem);
  }
});
