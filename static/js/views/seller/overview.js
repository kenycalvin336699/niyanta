/*
  The seller's first page: what they are owed, what needs restocking and the
  latest orders for their items. Sellers never see buyers' names or addresses.
*/

import { html, mount, onSubmit } from "../../lib/dom.js";
import { icon } from "../../lib/icons.js";
import { get, patch } from "../../lib/api.js";
import { state } from "../../lib/store.js";
import { money, number, quantityText, statusLabel, timeAgo } from "../../lib/format.js";
import { pageHead, statTile, ledgerRow, wholeNumber } from "../../lib/console.js";
import { busy, toast, toastError } from "../../lib/ui.js";

let live = null;

async function load(page) {
  const [totals, recent] = await Promise.all([get("/api/seller/summary"), get("/api/seller/orders?limit=6")]);
  page.totals = totals;
  page.recent = recent.lines;
}

function restockTable(items) {
  return html`
    <section class="panel panel-flush">
      <div class="panel-head">
        <h2 class="panel-title">Needs restocking</h2>
        <a class="linkish" href="#/seller/items?show=low">See all low-stock items</a>
      </div>
      <div class="table-wrap table-bare">
        <table class="table table-stack">
          <thead><tr><th>Item</th><th>Stock</th><th class="fit">Set new stock</th></tr></thead>
          <tbody>
            ${items.map(
              (item) => html`
                <tr>
                  <td class="cell-first" data-label=""><strong>${item.name}</strong></td>
                  <td data-label="Stock">${
                    item.stock === 0
                      ? html`<span class="chip chip-bad">Out of stock</span>`
                      : html`<span class="chip chip-warn">${quantityText(item.stock, item.unit)} left</span>`
                  }</td>
                  <td class="fit" data-label="New stock">
                    <form class="cluster" data-submit="sov-restock" data-id="${item.id}">
                      <input class="input input-sm cell-input" type="number" inputmode="numeric" min="0" max="1000000" name="stock" placeholder="0" required aria-label="New stock for ${item.name}">
                      <button class="btn btn-sm btn-primary" type="submit">Save</button>
                    </form>
                  </td>
                </tr>`
            )}
          </tbody>
        </table>
      </div>
    </section>`;
}

function paint(page) {
  const t = page.totals;
  const user = state.user;
  const restock = t.out_of_stock.concat(t.low_stock);
  mount(page.box, html`
    ${pageHead({
      title: user.shop_name || user.name,
      sub: "Your money, your stock and your latest orders in one place.",
      actions: html`<a class="btn btn-primary" href="#/seller/items/new">${icon("plus")} Add an item</a>`,
    })}
    <div class="stats">
      ${statTile({
        label: "Open orders",
        value: number(t.open_orders),
        note: t.open_orders ? "On their way to buyers" : "Nothing waiting",
        href: "#/seller/orders",
        attn: t.open_orders > 0,
      })}
      ${statTile({ label: "Items sold", value: number(t.items_sold), note: "In orders that were not cancelled" })}
      ${statTile({
        label: "Items in the shop",
        value: t.live + " of " + t.products,
        note: t.products > t.live ? number(t.products - t.live) + " hidden" : "All shown",
        href: "#/seller/items",
      })}
      ${statTile({
        label: "Needs restocking",
        value: number(restock.length),
        note: restock.length ? "Low or out of stock" : "Stock looks fine",
        href: "#/seller/items?show=low",
        attn: restock.length > 0,
      })}
    </div>
    <section class="ledger two" aria-label="Your money and your latest orders">
      <div class="stack stack-l">
        <h2 class="lg-title">Your money</h2>
        <div class="lg-rows">
          ${ledgerRow("Delivered orders", money(t.delivered_paise), { note: "Counted when the order is delivered" })}
          ${ledgerRow("Waiting for delivery", money(t.pending_paise))}
          ${ledgerRow("Paid to you", money(t.paid_paise))}
          ${ledgerRow("Due to you now", money(t.due_paise), { hot: true })}
        </div>
      </div>
      <div class="stack stack-l">
        <h2 class="lg-title">Latest orders</h2>
        ${page.recent.length
          ? html`<div class="lg-rows">${page.recent.map((line) =>
              ledgerRow(html`${line.name} × ${quantityText(line.quantity, line.unit)}`, money(line.earn_paise), {
                note: html`Order #${line.order_id} · ${statusLabel(line.status)} · ${timeAgo(line.created_at)}`,
              })
            )}</div>`
          : html`<p class="lg-empty">No orders yet. They appear here as soon as a buyer orders one of your items.</p>`}
      </div>
    </section>
    ${restock.length ? restockTable(restock) : ""}`);
}

export async function render(box, ctx, shell) {
  const page = { box, shell, totals: null, recent: [] };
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
      if (live === page) live = null;
    },
  };
}

onSubmit("sov-restock", async (form) => {
  if (!live) return;
  const stock = wholeNumber(form.elements.stock.value, 0, 1000000);
  if (stock === null) {
    toast("Type a whole number from 0 to 1,000,000.", { kind: "bad" });
    return;
  }
  const page = live;
  try {
    await busy(form.querySelector('[type="submit"]'), () => patch("/api/seller/products/" + form.dataset.id, { stock }));
    toast("Stock updated.");
    await load(page);
    if (live === page) paint(page);
  } catch (problem) {
    toastError(problem);
  }
});
