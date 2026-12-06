/*
  Every order, newest first. The owner can search, filter by status, move an
  order along in one click, open its details (with the sellers' prices and the
  margin) and export the list as a CSV file.
*/

import { html, $, mount, remount, onClick, onInput, onSubmit, debounce } from "../../lib/dom.js";
import { icon } from "../../lib/icons.js";
import { get, post, query } from "../../lib/api.js";
import { money, number, plural, dateTime, quantityText, statusLabel, STATUS_ACTION } from "../../lib/format.js";
import { statusChip, emptyState, orderTimeline, orderEvents, mapAddressLink, gstRow } from "../../lib/parts.js";
import { navigate } from "../../lib/router.js";
import { pageHead, searchBox, routedModal } from "../../lib/console.js";
import { busy, confirmDialog, toast, toastError } from "../../lib/ui.js";

const LIST = "/owner/orders";
const CHUNK = 50;
const STATUSES = ["placed", "confirmed", "out_for_delivery", "delivered", "cancelled"];
let live = null;

function readFilters(ctx) {
  const status = ctx.query.get("status") || "";
  return {
    status: STATUSES.includes(status) ? status : "",
    q: (ctx.query.get("q") || "").trim().slice(0, 80),
  };
}

function address(filters, change = {}) {
  const f = Object.assign({}, filters, change);
  const search = new URLSearchParams();
  if (f.status) search.set("status", f.status);
  if (f.q) search.set("q", f.q);
  const text = search.toString();
  return LIST + (text ? "?" + text : "");
}

const listQuery = (f, extra = {}) => query(Object.assign({ status: f.status, q: f.q }, extra));
const nextStep = (order) => (order.next_statuses || []).find((status) => status !== "cancelled") || "";

// ---------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------
function pills(page) {
  const total = STATUSES.reduce((sum, key) => sum + (page.counts[key] || 0), 0);
  const pill = (status, label, count, attn) => html`
    <a class="pill ${attn && count ? "pill-attn" : ""}" href="#${address(page.f, { status })}" aria-current="${String(page.f.status === status)}">${label} <small>${number(count)}</small></a>`;
  return html`${pill("", "All", total, false)}${STATUSES.map((status) => pill(status, statusLabel(status), page.counts[status] || 0, status === "placed"))}`;
}

function row(order) {
  const step = nextStep(order);
  const lines = order.items.length;
  return html`
    <tr class="${order.status === "cancelled" ? "is-off" : ""}">
      <td class="cell-first" data-label="Order"><a class="row-link" href="#${LIST}/${order.id}" data-click="oor-open" data-id="${order.id}">#${order.id}</a></td>
      <td data-label="Customer"><span class="cell-name"><strong>${order.customer_name}</strong><span>${order.phone}</span></span></td>
      <td class="tight" data-label="Placed">${dateTime(order.created_at)}</td>
      <td class="num" data-label="Total">
        <span class="cell-two">
          <strong>${money(order.total_paise)}</strong>
          <small class="example">${number(lines)} ${plural(lines, "item")}</small>
        </span>
      </td>
      <td class="num" data-label="Your margin">${money(order.margin_paise)}</td>
      <td data-label="Status" data-fold-summary="${money(order.total_paise)} · ${statusLabel(order.status)}">${statusChip(order.status)}</td>
      <td class="fit" data-label="">
        <div class="row-actions">
          ${step ? html`<button class="btn btn-sm btn-primary" type="button" data-click="oor-advance" data-id="${order.id}" data-status="${step}">${STATUS_ACTION[step]}</button>` : ""}
          <a class="btn btn-sm" href="#${LIST}/${order.id}" data-click="oor-open" data-id="${order.id}">View</a>
        </div>
      </td>
    </tr>`;
}

function paintList(page) {
  mount($("#oor-pills"), pills(page));
  const csv = $("#oor-csv");
  if (csv) csv.setAttribute("href", "/api/admin/orders.csv" + listQuery(page.f));
  const slot = $("#oor-list");
  const filtered = page.f.status || page.f.q;
  if (!page.orders.length) {
    remount(slot, emptyState({
      iconName: "receipt",
      title: filtered ? "No orders match" : "No orders yet",
      text: filtered ? "Try another word or show all orders." : "When a buyer places an order it appears here at once.",
      action: filtered ? html`<a class="btn" href="#${LIST}">Show all orders</a>` : "",
    }));
    return;
  }
  remount(slot, html`
    <div class="table-wrap">
      <table data-android-fold class="table table-stack table-dense">
        <thead>
          <tr><th>Order</th><th>Customer</th><th>Placed</th><th class="num">Total</th><th class="num">Your margin</th><th>Status</th><th class="fit"><span class="vh">Actions</span></th></tr>
        </thead>
        <tbody>${page.orders.map(row)}</tbody>
      </table>
    </div>
    <p class="list-foot muted">
      Showing ${number(page.orders.length)} of ${number(page.total)} ${plural(page.total, "order")}.
      ${page.orders.length < page.total ? html`<button class="btn btn-sm" type="button" data-click="oor-more">Show more</button>` : ""}
    </p>`);
}

async function reload(page) {
  const ticket = (page.listTicket += 1);
  const data = await get("/api/admin/orders" + listQuery(page.f, { limit: CHUNK, offset: 0 }));
  if (ticket !== page.listTicket || live !== page) return;
  page.orders = data.orders;
  page.total = data.total;
  page.counts = data.counts;
  paintList(page);
}

// ---------------------------------------------------------------------------
// The details window
// ---------------------------------------------------------------------------
function detailBody(order) {
  const cancelled = order.status === "cancelled";
  const owedToSellers = order.items.reduce((sum, item) => sum + item.seller_price_paise * item.quantity, 0);
  return html`
    <div class="order-modal">
      <div class="cluster">${statusChip(order.status)}<span class="muted">Placed ${dateTime(order.created_at)}</span></div>
      ${cancelled
        ? html`<div class="notice notice-bad">${icon("ban")}<span>This order was cancelled. The items went back into stock.</span></div>`
        : html`<div class="panel">${orderTimeline(order)}</div>`}
      <div class="order-sides">
        <section class="panel stack">
          <h3 class="panel-title">Customer</h3>
          <dl class="stack">
            <div class="kv"><dt>Name</dt><dd>${order.customer_name}</dd></div>
            <div class="kv"><dt>Phone</dt><dd><a href="tel:${order.phone}">${order.phone}</a></dd></div>
            <div class="kv"><dt>Address</dt><dd class="stack stack-s"><span class="address">${order.address}</span><div>${mapAddressLink(order.address)}</div></dd></div>
            ${order.note ? html`<div class="kv"><dt>Note from the buyer</dt><dd>${order.note}</dd></div>` : ""}
            <div class="kv"><dt>Payment</dt><dd>${order.payment_method}</dd></div>
            ${order.buyer ? html`<div class="kv"><dt>Account</dt><dd>${order.buyer.email}</dd></div>` : ""}
          </dl>
        </section>
        <section class="panel stack">
          <h3 class="panel-title">The money</h3>
          <div class="stack stack-s">
            <div class="sum-row muted"><span>Goods (buyer prices)</span><span>${money(order.subtotal_paise)}</span></div>
            <div class="sum-row muted"><span>Delivery</span><span>${order.delivery_fee_paise ? money(order.delivery_fee_paise) : "Free"}</span></div>
            ${gstRow(order.gst_rate_bp, order.gst_paise)}
        <div class="sum-row sum-total"><span>Order total</span><span>${money(order.total_paise)}</span></div>
            <div class="sum-row muted"><span>Owed to sellers</span><span>${money(owedToSellers)}</span></div>
            <div class="sum-row"><strong>Your margin</strong><strong class="num-hot">${money(order.margin_paise)}</strong></div>
          </div>
        </section>
      </div>
      ${["confirmed", "out_for_delivery"].includes(order.status) ? html`
        <form class="panel stack" data-submit="oor-assign-delivery">
          <h3 class="panel-title">Delivery assignment</h3>
          <label class="field">
            <span>Delivery staff</span>
            <select name="delivery_id" class="select">
              <option value="0">Unassigned</option>
              ${order.delivery_id && !order.delivery_staff.some((staff) => staff.id === order.delivery_id)
                ? html`<option value="${order.delivery_id}" selected disabled>Current account is blocked</option>` : ""}
              ${order.delivery_staff.map((staff) => html`
                <option value="${staff.id}" ${staff.id === order.delivery_id ? "selected" : ""}>${staff.name}</option>`)}
            </select>
          </label>
          ${order.delivery_staff.length ? "" : html`<p class="hint">Create a delivery account in People to assign this order.</p>`}
          <button type="submit" class="btn btn-sm">Save assignment</button>
        </form>` : ""}
      <div class="table-wrap">
        <table class="table table-stack">
          <thead><tr><th>Item</th><th>Seller</th><th class="num">Quantity</th><th class="num">Seller price</th><th class="num">Buyer price</th><th class="num">Your margin</th></tr></thead>
          <tbody>
            ${order.items.map(
              (item) => html`
                <tr>
                  <td class="cell-first" data-label="Item"><strong>${item.name}</strong></td>
                  <td data-label="Seller">${item.seller_shop}</td>
                  <td class="num" data-label="Quantity">${quantityText(item.quantity, item.unit)}</td>
                  <td class="num" data-label="Seller price">${money(item.seller_price_paise)}</td>
                  <td class="num" data-label="Buyer price">${money(item.price_paise)}</td>
                  <td class="num" data-label="Your margin">${money(item.profit_paise)}</td>
                </tr>`
            )}
          </tbody>
        </table>
      </div>
      <section class="stack"><h3 class="panel-title">History</h3>${orderEvents(order)}</section>
      ${(order.next_statuses || []).length
        ? html`
          <div class="field">
            <label for="oor-note">Note for the history <span class="hint">(optional, buyers can see it)</span></label>
            <input class="input" id="oor-note" maxlength="200" placeholder="For example: driver will call before arriving" autocomplete="off">
          </div>`
        : ""}
    </div>`;
}

function detailFoot(order) {
  const steps = order.next_statuses || [];
  return html`
    ${steps.includes("cancelled")
      ? html`<button class="btn btn-danger" type="button" data-click="oor-status" data-status="cancelled">${icon("ban")} ${STATUS_ACTION.cancelled}</button>`
      : ""}
    <button class="btn" type="button" data-click="close-modal">Close</button>
    ${steps.filter((status) => status !== "cancelled").map(
      (status) => html`<button class="btn btn-primary" type="button" data-click="oor-status" data-status="${status}">${STATUS_ACTION[status]}</button>`
    )}`;
}

async function sync(page) {
  const id = page.ctx.params.id;
  if (!id) {
    page.ticket += 1;
    page.detail = null;
    page.routed.hide();
    return;
  }
  const wanted = Number(id);
  if (!Number.isInteger(wanted) || wanted < 1) {
    navigate(LIST, { replace: true });
    return;
  }
  if (page.routed.isShowing("order-" + wanted)) return;
  const ticket = (page.ticket += 1);
  try {
    const result = await get("/api/admin/orders/" + wanted);
    if (page.ticket !== ticket || live !== page) return;
    page.detail = result.order;
    page.routed.show("order-" + wanted, {
      title: "Order #" + wanted,
      size: "wide",
      body: detailBody(result.order),
      foot: detailFoot(result.order),
      onClose: () => {
        if (page.detail && page.detail.id === wanted) page.detail = null;
      },
    });
  } catch (problem) {
    if (page.ticket !== ticket || live !== page) return;
    toast(problem.status === 404 ? "We could not find that order." : problem.message, { kind: "bad" });
    navigate(LIST, { replace: true });
  }
}

// ---------------------------------------------------------------------------
// Changing an order
// ---------------------------------------------------------------------------
/** Put the server's new version of an order into the list, the counts and the open window. */
function applyOrder(page, beforeStatus, fresh) {
  if (beforeStatus !== fresh.status) {
    page.counts[beforeStatus] = Math.max(0, (page.counts[beforeStatus] || 0) - 1);
    page.counts[fresh.status] = (page.counts[fresh.status] || 0) + 1;
  }
  const at = page.orders.findIndex((entry) => entry.id === fresh.id);
  if (at !== -1) {
    if (page.f.status && fresh.status !== page.f.status) {
      page.orders.splice(at, 1);
      page.total = Math.max(0, page.total - 1);
    } else {
      page.orders[at] = fresh;
    }
  }
  if (page.detail && page.detail.id === fresh.id) {
    page.detail = Object.assign({}, fresh, { buyer: page.detail.buyer });
    const body = $("#modal .dialog-body");
    const foot = $("#modal .dialog-foot");
    if (body) mount(body, detailBody(page.detail));
    if (foot) mount(foot, detailFoot(page.detail));
  }
  paintList(page);
}

async function changeStatus(page, order, status, note, button) {
  try {
    const result = await busy(button, () => post("/api/admin/orders/" + order.id + "/status", { status, note }));
    if (!result || live !== page) return;
    applyOrder(page, order.status, result.order);
    toast("Order #" + order.id + ": " + statusLabel(result.order.status) + ".");
    page.shell.refreshBadges();
  } catch (problem) {
    toastError(problem);
    // Someone else may have moved it already. Show how things really are.
    try {
      await reload(page);
    } catch (ignored) {
      /* nothing more to do */
    }
  }
}

// ---------------------------------------------------------------------------
// The page
// ---------------------------------------------------------------------------
export async function render(box, ctx, shell) {
  const page = {
    box,
    shell,
    ctx,
    f: readFilters(ctx),
    orders: [],
    total: 0,
    counts: {},
    listTicket: 0,
    ticket: 0,
    detail: null,
    routed: routedModal(LIST),
  };
  live = page;
  mount(box, html`
    ${pageHead({
      title: "Orders",
      sub: "Every order, newest first. Open one to see the details and move it along.",
      actions: html`<a class="btn" id="oor-csv" href="/api/admin/orders.csv" download>${icon("download")} Export as CSV</a>`,
    })}
    <div class="con-toolbar">
      ${searchBox({ id: "oor-q", value: page.f.q, placeholder: "Search name, phone or order number", input: "oor-search" })}
    </div>
    <div class="pills" id="oor-pills"></div>
    <div id="oor-list"></div>`);
  await reload(page);
  sync(page);

  return {
    async update(next) {
      page.ctx = next;
      const before = page.f;
      page.f = readFilters(next);
      if (before.status !== page.f.status || before.q !== page.f.q) {
        const search = $("#oor-q");
        if (search && document.activeElement !== search) search.value = page.f.q;
        try {
          await reload(page);
        } catch (problem) {
          toastError(problem);
        }
      }
      sync(page);
    },
    async refresh() {
      if (live !== page) return;
      try {
        await reload(page);
      } catch (problem) {
        /* The next check will try again. */
      }
    },
    cleanup() {
      page.ticket += 1;
      page.routed.hide();
      if (live === page) live = null;
    },
  };
}

// ---------------------------------------------------------------------------
// Clicks
// ---------------------------------------------------------------------------
const typeSearch = debounce((input) => {
  if (live) navigate(address(live.f, { q: input.value.trim() }), { replace: true });
}, 280);

onInput("oor-search", (input) => typeSearch(input));

onClick("oor-open", (link) => {
  if (!live) return;
  live.routed.arrived();
  navigate(LIST + "/" + link.dataset.id);
});

onClick("oor-more", async (button) => {
  const page = live;
  if (!page) return;
  try {
    const data = await busy(button, () => get("/api/admin/orders" + listQuery(page.f, { limit: CHUNK, offset: page.orders.length })));
    if (!data || live !== page) return;
    page.orders = page.orders.concat(data.orders);
    page.total = data.total;
    page.counts = data.counts;
    paintList(page);
  } catch (problem) {
    toastError(problem);
  }
});

onClick("oor-advance", async (button) => {
  const page = live;
  if (!page) return;
  const order = page.orders.find((entry) => entry.id === Number(button.dataset.id));
  if (order) await changeStatus(page, order, button.dataset.status, "", button);
});

onClick("oor-status", async (button) => {
  const page = live;
  if (!page || !page.detail) return;
  const order = page.detail;
  const status = button.dataset.status;
  if (status === "cancelled") {
    const sure = await confirmDialog({
      title: "Cancel order #" + order.id + "?",
      message: "The items go back into stock and the buyer sees the order as cancelled. You cannot undo this.",
      confirmLabel: "Cancel order",
      cancelLabel: "Keep order",
      danger: true,
    });
    if (!sure || live !== page || !page.detail) return;
  }
  const note = $("#oor-note");
  await changeStatus(page, order, status, note ? note.value.trim() : "", button);
});

onSubmit("oor-assign-delivery", async (form) => {
  const page = live;
  const order = page?.detail;
  if (!order) return;
  const deliveryId = Number(form.elements.delivery_id.value);
  if (deliveryId === order.delivery_id) return;
  try {
    const result = await busy(form.querySelector("button"), () =>
      post("/api/admin/orders/" + order.id + "/delivery", { delivery_id: deliveryId }));
    if (!result || live !== page || page.detail?.id !== order.id) return;
    applyOrder(page, order.status, result.order);
    toast(deliveryId ? "Delivery assigned." : "Delivery unassigned.");
  } catch (problem) {
    toastError(problem);
  }
});
