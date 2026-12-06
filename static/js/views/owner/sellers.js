/*
  Sellers and payouts. A seller earns their own price for each item once the
  order is delivered. The owner pays sellers outside this website (cash, UPI or
  bank) and records each payment here, which lowers the amount due.
*/

import { html, $, mount, onClick, onSubmit, formValues } from "../../lib/dom.js";
import { icon } from "../../lib/icons.js";
import { get, post } from "../../lib/api.js";
import { money, number, plural, dateTime, timeAgo } from "../../lib/format.js";
import { emptyState } from "../../lib/parts.js";
import { pageHead, statTile, rupeesToPaise, paiseToRupees } from "../../lib/console.js";
import { busy, openModal, closeModal, formError, toast, toastError } from "../../lib/ui.js";

let live = null;

async function load(page) {
  const [sellers, payouts] = await Promise.all([get("/api/admin/sellers"), get("/api/admin/payouts")]);
  page.sellers = sellers.sellers;
  page.payouts = payouts.payouts;
}

function sum(list, key) {
  return list.reduce((total, entry) => total + entry[key], 0);
}

function sellerRow(seller) {
  return html`
    <tr class="${seller.is_active ? "" : "is-off"}">
      <td class="cell-first" data-label="">
        <span class="cell-name">
          <strong>${seller.shop_name || seller.name}</strong>
          <span>${seller.name}${seller.phone ? " · " + seller.phone : ""}</span>
          <span>${seller.email}</span>
          ${seller.is_active ? "" : html`<span class="num-hot">Blocked</span>`}
        </span>
      </td>
      <td class="num" data-label="Due now" data-fold-summary="${money(seller.due_paise)} due">${seller.due_paise ? html`<strong class="num-hot">${money(seller.due_paise)}</strong>` : html`<span class="muted">${money(0)}</span>`}</td>
      <td class="num" data-label="Paid so far">
        <span class="cell-two">
          <span>${money(seller.paid_paise)}</span>
          <small class="example">${seller.last_paid_at ? "last paid " + timeAgo(seller.last_paid_at) : "not paid yet"}</small>
        </span>
      </td>
      <td class="num" data-label="Waiting for delivery">
        <span class="cell-two">
          <span>${money(seller.pending_paise)}</span>
          <small class="example">${number(seller.open_orders)} open ${plural(seller.open_orders, "order")}</small>
        </span>
      </td>
      <td class="fit" data-label="">
        <div class="row-actions">
          <button class="btn btn-sm ${seller.due_paise ? "btn-primary" : ""}" type="button" data-click="ose-pay" data-id="${seller.id}" ${seller.due_paise ? "" : "disabled"}>${icon("wallet")} Record payment</button>
          <button class="btn btn-sm" type="button" data-click="ose-history" data-id="${seller.id}">History</button>
        </div>
      </td>
    </tr>`;
}

function payoutsTable(payouts, withSeller) {
  return html`
    <div class="table-wrap table-bare">
      <table data-android-fold class="table table-stack">
        <thead><tr><th>Date</th>${withSeller ? html`<th>Seller</th>` : ""}<th class="num">Amount</th><th>Note</th></tr></thead>
        <tbody>
          ${payouts.map(
            (payout) => html`
              <tr>
                <td class="cell-first tight" data-label="Date">${dateTime(payout.created_at)}</td>
                ${withSeller ? html`<td data-label="Seller">${payout.seller}</td>` : ""}
                <td class="num" data-label="Amount" data-fold-summary="${money(payout.amount_paise)}"><strong>${money(payout.amount_paise)}</strong></td>
                <td data-label="Note">${payout.note || html`<span class="muted">No note</span>`}</td>
              </tr>`
          )}
        </tbody>
      </table>
    </div>`;
}

function paint(page) {
  const due = sum(page.sellers, "due_paise");
  const owed = page.sellers.filter((seller) => seller.due_paise > 0).length;
  mount(page.box, html`
    ${pageHead({
      title: "Sellers & payouts",
      sub: "Sellers earn their own price once an order is delivered. Pay them outside this website, then record the payment here.",
    })}
    <div class="stats">
      ${statTile({
        label: "Owed to sellers now",
        value: money(due),
        note: owed ? number(owed) + " " + plural(owed, "seller") + " to pay" : "Nobody is owed",
        attn: due > 0,
      })}
      ${statTile({ label: "Paid so far", value: money(sum(page.sellers, "paid_paise")), note: "Across all sellers" })}
      ${statTile({ label: "Waiting for delivery", value: money(sum(page.sellers, "pending_paise")), note: "Becomes due once delivered" })}
      ${statTile({ label: "Sellers", value: number(page.sellers.length), note: number(sum(page.sellers, "open_orders")) + " open orders" })}
    </div>
    ${page.sellers.length
      ? html`
        <div class="table-wrap">
          <table data-android-fold class="table table-stack table-dense">
            <thead>
              <tr>
                <th>Seller</th><th class="num">Due now</th><th class="num">Paid so far</th>
                <th class="num">Waiting for delivery</th><th class="fit"><span class="vh">Actions</span></th>
              </tr>
            </thead>
            <tbody>${page.sellers.map(sellerRow)}</tbody>
          </table>
        </div>`
      : emptyState({
          iconName: "store",
          title: "No sellers yet",
          text: "Sellers sign up from the “Sell on” link in the footer. They appear here with what they have earned.",
        })}
    <section class="panel panel-flush">
      <div class="panel-head">
        <h2 class="panel-title">Recent payments</h2>
        <span class="muted">Latest ${number(page.payouts.length)}</span>
      </div>
      ${page.payouts.length
        ? payoutsTable(page.payouts, true)
        : emptyState({ iconName: "wallet", title: "No payments recorded yet", text: "When you pay a seller, record it with “Record payment”." })}
    </section>`);
}

export async function render(box, ctx, shell) {
  const page = { box, shell, sellers: [], payouts: [] };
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

// ---------------------------------------------------------------------------
// Recording a payment
// ---------------------------------------------------------------------------
onClick("ose-pay", (button) => {
  const page = live;
  if (!page) return;
  const seller = page.sellers.find((entry) => entry.id === Number(button.dataset.id));
  if (!seller || !seller.due_paise) return;
  const name = seller.shop_name || seller.name;
  openModal({
    title: "Pay " + name,
    size: "narrow",
    body: html`
      <form id="ose-pay-form" class="stack stack-l" data-submit="ose-pay-save" data-id="${seller.id}" novalidate>
        <div class="notice notice-info">
          ${icon("info")}
          <span>${name} is owed <strong>${money(seller.due_paise)}</strong> for delivered orders. Pay them in cash, by UPI or by bank, then record it here.</span>
        </div>
        <div class="field">
          <label for="ose-amount">Amount you paid</label>
          <div class="input-group">
            <span class="input-affix" aria-hidden="true">₹</span>
            <input class="input" id="ose-amount" name="amount" inputmode="decimal" value="${paiseToRupees(seller.due_paise)}" autocomplete="off">
          </div>
          <span class="hint">The full amount is filled in. Lower it if you paid only part.</span>
        </div>
        <div class="field">
          <label for="ose-note">Note <span class="hint">(optional)</span></label>
          <input class="input" id="ose-note" name="note" maxlength="120" placeholder="For example: UPI reference 4821" autocomplete="off">
        </div>
        <div class="form-error" data-form-error role="alert" hidden></div>
      </form>`,
    foot: html`
      <button class="btn" type="button" data-click="close-modal">Cancel</button>
      <button class="btn btn-primary" type="submit" form="ose-pay-form">${icon("check")} Record payment</button>`,
  });
  const amount = $("#ose-amount");
  if (amount) amount.select();
});

onSubmit("ose-pay-save", async (form) => {
  const page = live;
  if (!page) return;
  const seller = page.sellers.find((entry) => entry.id === Number(form.dataset.id));
  if (!seller) return;
  const values = formValues(form);
  const paise = rupeesToPaise(values.amount);
  formError(form, "");
  if (paise === null || paise < 1) {
    form.elements.amount.focus();
    formError(form, "Type the amount as a number, like 2500 or 2500.50.");
    return;
  }
  if (paise > seller.due_paise) {
    form.elements.amount.focus();
    formError(form, "That is more than the " + money(seller.due_paise) + " that is due.");
    return;
  }
  try {
    const button = document.querySelector('button[form="ose-pay-form"]');
    const result = await busy(button, () => post("/api/admin/payouts", { seller_id: seller.id, amount_paise: paise, note: String(values.note || "").trim() }));
    if (!result) return;
    closeModal();
    toast("Recorded " + money(paise) + " paid to " + (seller.shop_name || seller.name) + ".");
    if (live !== page) return;
    await load(page);
    if (live === page) paint(page);
  } catch (problem) {
    formError(form, problem.message);
  }
});

onClick("ose-history", async (button) => {
  const page = live;
  if (!page) return;
  const seller = page.sellers.find((entry) => entry.id === Number(button.dataset.id));
  if (!seller) return;
  try {
    const data = await busy(button, () => get("/api/admin/payouts?seller_id=" + seller.id));
    if (!data || live !== page) return;
    openModal({
      title: "Payments to " + (seller.shop_name || seller.name),
      size: "narrow",
      body: data.payouts.length
        ? payoutsTable(data.payouts, false)
        : emptyState({ iconName: "wallet", title: "No payments yet", text: "Nothing has been recorded for this seller." }),
      foot: html`<button class="btn" type="button" data-click="close-modal">Close</button>`,
    });
  } catch (problem) {
    toastError(problem);
  }
});
