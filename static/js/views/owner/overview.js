/*
  The owner's first page: what needs attention today, sales and margin so far,
  and the last 14 days as a chart.
*/

import { html, $, mount } from "../../lib/dom.js";
import { icon } from "../../lib/icons.js";
import { get } from "../../lib/api.js";
import { state } from "../../lib/store.js";
import { money, number, plural, timeAgo, statusLabel } from "../../lib/format.js";
import { statusChip, emptyState } from "../../lib/parts.js";
import { createChart } from "../../lib/chart.js";
import { pageHead, statTile, ledgerRow } from "../../lib/console.js";

let live = null;

const SERIES = [
  { key: "goods_paise", label: "Sales", kind: "money" },
  { key: "orders", label: "Orders", kind: "count", unit: "order" },
  { key: "margin_paise", label: "Margin", kind: "money" },
];

async function load(page) {
  // The server needs to know the owner's time zone to cut the days at midnight.
  const minutesEast = -new Date().getTimezoneOffset();
  page.data = await get("/api/admin/summary?tz=" + minutesEast);
}

function demoNotice() {
  return html`
    <div class="notice notice-warn" role="note">
      ${icon("alert")}
      <div>
        <strong>Demo data is on.</strong> The sample sellers and buyers share a password that is written in the manual, so anyone can sign in as them.
        Before real customers use the shop, stop it, run <code>python manage.py reset</code>, and start it again without <code>--demo</code>.
      </div>
    </div>`;
}

function recentOrders(orders) {
  if (!orders.length) {
    return emptyState({ iconName: "receipt", title: "No orders yet", text: "New orders appear here, newest first." });
  }
  return html`
    <div class="table-wrap table-bare">
      <table data-android-fold class="table table-stack">
        <thead><tr><th>Order</th><th>Customer</th><th>Placed</th><th class="num">Total</th><th>Status</th></tr></thead>
        <tbody>
          ${orders.map(
            (order) => html`
              <tr>
                <td class="cell-first" data-label="Order"><a class="row-link" href="#/owner/orders/${order.id}">#${order.id}</a></td>
                <td data-label="Customer">${order.customer_name}</td>
                <td class="tight" data-label="Placed">${timeAgo(order.created_at)}</td>
                <td class="num" data-label="Total"><strong>${money(order.total_paise)}</strong></td>
                <td data-label="Status" data-fold-summary="${money(order.total_paise)} · ${statusLabel(order.status)}">${statusChip(order.status)}</td>
              </tr>`
          )}
        </tbody>
      </table>
    </div>`;
}

function paint(page) {
  const d = page.data;
  const a = d.attention;
  const s = d.sales;
  if (page.chart) page.chart.destroy();
  mount(page.box, html`
    ${pageHead({
      title: "Overview",
      sub: state.config.site_name + " at a glance: what needs you today, and how sales and margin are going.",
      actions: html`<a class="btn" href="#/owner/people?role=delivery">${icon("truck")} Delivery staff</a><a class="btn btn-primary" href="#/owner/items/new">${icon("plus")} Add an item</a>`,
    })}
    ${state.config.demo ? demoNotice() : ""}
    <div class="stats">
      ${statTile({
        label: "New orders",
        value: number(a.placed),
        note: a.placed ? "Waiting for you to confirm" : "All caught up",
        href: "#/owner/orders?status=placed",
        attn: a.placed > 0,
      })}
      ${statTile({
        label: "Low or empty stock",
        value: number(a.low_stock),
        note: a.low_stock ? "Shown items at or below " + state.config.low_stock_threshold : "Stock looks fine",
        href: "#/owner/items?show=low",
        attn: a.low_stock > 0,
      })}
      ${statTile({
        label: "Sellers to pay",
        value: number(a.sellers_due),
        note: a.sellers_due ? money(a.due_paise) + " is due" : "Nobody is owed",
        href: "#/owner/sellers",
        attn: a.sellers_due > 0,
      })}
      ${statTile({
        label: "In the shop",
        value: number(d.listed),
        note: number(d.people.sellers) + " " + plural(d.people.sellers, "seller") + " · " + number(d.people.buyers) + " " + plural(d.people.buyers, "buyer"),
        href: "#/owner/items",
      })}
    </div>
    <section class="ledger two" aria-label="Sales so far and the last 14 days">
      <div class="stack stack-l">
        <h2 class="lg-title">Sales so far</h2>
        <div class="lg-rows">
          ${ledgerRow("Orders taken", number(s.orders), { note: "Cancelled orders are not counted" })}
          ${ledgerRow("Goods sold", money(s.goods_paise), { note: "What buyers paid for the items" })}
          ${ledgerRow("Delivery fees", money(s.delivery_paise), { note: "Charged to buyers, kept by the shop" })}
          ${ledgerRow("Your margin", money(s.margin_paise), { hot: true, note: money(s.margin_delivered_paise) + " of it is on delivered orders" })}
        </div>
      </div>
      <div class="chart" id="oov-chart"></div>
    </section>
    <section class="panel panel-flush">
      <div class="panel-head">
        <h2 class="panel-title">Latest orders</h2>
        <a class="linkish" href="#/owner/orders">See all orders</a>
      </div>
      ${recentOrders(d.recent_orders)}
    </section>`);
  page.chart = createChart($("#oov-chart"), {
    title: "Last 14 days",
    note: "Cancelled orders are left out",
    days: d.chart,
    series: SERIES,
  });
}

export async function render(box) {
  const page = { box, data: null, chart: null };
  live = page;
  await load(page);
  paint(page);
  return {
    async refresh() {
      if (live !== page) return;
      try {
        await load(page);
        if (live === page) paint(page);
      } catch (problem) {
        /* The next check will try again. */
      }
    },
    cleanup() {
      if (page.chart) page.chart.destroy();
      if (live === page) live = null;
    },
  };
}
