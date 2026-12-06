/*
  Orders for the seller's items, one line per item. Sellers see what was
  ordered and what they earn, never who ordered it or what the buyer paid.
*/

import { html, $, mount, remount, onClick } from "../../lib/dom.js";
import { get } from "../../lib/api.js";
import { money, number, quantityText, dateTime, plural, statusLabel } from "../../lib/format.js";
import { statusChip, emptyState } from "../../lib/parts.js";
import { pageHead } from "../../lib/console.js";
import { busy, toastError } from "../../lib/ui.js";

const LIST = "/seller/orders";
const CHUNK = 200;
const OPEN = ["placed", "confirmed", "out_for_delivery"];
let live = null;

const readShow = (ctx) => {
  const show = ctx.query.get("show");
  return show === "open" || show === "delivered" || show === "cancelled" ? show : "";
};

function visible(page) {
  const show = page.show;
  return page.lines.filter((line) => {
    if (show === "open") return OPEN.includes(line.status);
    if (show) return line.status === show;
    return true;
  });
}

function pills(page) {
  const count = (test) => page.lines.filter(test).length;
  const pill = (show, label, number_) => html`
    <a class="pill" href="#${LIST}${show ? "?show=" + show : ""}" aria-current="${String(page.show === show)}">${label} <small>${number(number_)}</small></a>`;
  return html`
    ${pill("", "All", page.lines.length)}
    ${pill("open", "Open", count((line) => OPEN.includes(line.status)))}
    ${pill("delivered", "Delivered", count((line) => line.status === "delivered"))}
    ${pill("cancelled", "Cancelled", count((line) => line.status === "cancelled"))}`;
}

function paint(page) {
  const rows = visible(page);
  const worth = rows.filter((line) => line.status !== "cancelled").reduce((sum, line) => sum + line.earn_paise, 0);
  const more = page.total > page.lines.length;
  mount($("#sor-pills"), pills(page));
  const slot = $("#sor-list");
  if (!page.lines.length) {
    remount(slot, emptyState({
      iconName: "receipt",
      title: "No orders yet",
      text: "When a buyer orders one of your items, it shows up here.",
      action: html`<a class="btn btn-primary" href="#/seller/items">See my items</a>`,
    }));
    return;
  }
  if (!rows.length) {
    remount(slot, html`${emptyState({
      iconName: "search",
      title: "Nothing in this view",
      text: more ? "Older orders have not been loaded yet." : "No orders match this filter.",
      action: html`<a class="btn" href="#${LIST}">Show all orders</a>`,
    })}${more ? html`<p class="list-foot"><button class="btn btn-sm" type="button" data-click="sor-more">Load older orders</button></p>` : ""}`);
    return;
  }
  remount(slot, html`
    <div class="table-wrap">
      <table data-android-fold class="table table-stack">
        <thead>
          <tr><th>Order</th><th>Placed</th><th>Item</th><th class="num">Quantity</th><th class="num">Your price</th><th class="num">You earn</th><th>Status</th></tr>
        </thead>
        <tbody>
          ${rows.map(
            (line) => html`
              <tr class="${line.status === "cancelled" ? "is-off" : ""}">
                <td class="cell-first" data-label="Order"><strong>#${line.order_id}</strong></td>
                <td class="tight" data-label="Placed">${dateTime(line.created_at)}</td>
                <td data-label="Item" data-fold-label>${line.name}</td>
                <td class="num" data-label="Quantity">${quantityText(line.quantity, line.unit)}</td>
                <td class="num" data-label="Your price">${money(line.price_paise)}</td>
                <td class="num" data-label="You earn"><strong>${money(line.earn_paise)}</strong></td>
                <td data-label="Status" data-fold-summary="${money(line.earn_paise)} · ${statusLabel(line.status)}">${statusChip(line.status)}</td>
              </tr>`
          )}
        </tbody>
      </table>
    </div>
    <p class="list-foot muted">
      ${number(rows.length)} ${plural(rows.length, "line")} here, worth ${money(worth)} to you${rows.some((line) => line.status === "cancelled") ? " (cancelled lines are not counted)" : ""}.
      ${more ? html`<button class="btn btn-sm" type="button" data-click="sor-more">Load older orders</button>` : ""}
    </p>`);
}

async function loadMore(page, offset) {
  const data = await get("/api/seller/orders?limit=" + CHUNK + "&offset=" + offset);
  return data;
}

export async function render(box, ctx) {
  const first = await loadMore(null, 0);
  const page = { box, lines: first.lines, total: first.total, show: readShow(ctx) };
  live = page;
  mount(box, html`
    ${pageHead({
      title: "Orders",
      sub: "Orders for your items. The shop collects and delivers them, and you are paid once they are delivered.",
    })}
    <div class="pills" id="sor-pills"></div>
    <div id="sor-list"></div>`);
  paint(page);
  return {
    update(next) {
      const show = readShow(next);
      if (show !== page.show) {
        page.show = show;
        paint(page);
      }
    },
    async refresh() {
      if (live !== page) return;
      try {
        const data = await loadMore(page, 0);
        page.lines = data.lines;
        page.total = data.total;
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

onClick("sor-more", async (button) => {
  const page = live;
  if (!page) return;
  try {
    const data = await busy(button, () => loadMore(page, page.lines.length));
    if (!data || live !== page) return;
    page.lines = page.lines.concat(data.lines);
    page.total = data.total;
    paint(page);
  } catch (problem) {
    toastError(problem);
  }
});
