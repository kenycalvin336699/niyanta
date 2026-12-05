/*
  What the seller has earned and what the shop has paid so far.
  An order counts as earnings once it is delivered.
*/

import { html, mount } from "../../lib/dom.js";
import { get } from "../../lib/api.js";
import { money, dateTime, number, plural } from "../../lib/format.js";
import { emptyState } from "../../lib/parts.js";
import { pageHead, ledgerRow } from "../../lib/console.js";

let live = null;

function paint(page) {
  const t = page.data;
  mount(page.box, html`
    ${pageHead({
      title: "Earnings",
      sub: "You earn your own price for each item. The shop owner pays you and records every payment here.",
    })}
    <section class="ledger two" aria-label="Your earnings">
      <div class="stack stack-l">
        <h2 class="lg-title">The money</h2>
        <div class="lg-rows">
          ${ledgerRow("Earned in all orders", money(t.earned_paise), { note: "Includes orders that are not delivered yet" })}
          ${ledgerRow("Delivered orders", money(t.delivered_paise), { note: "Only these are ready to be paid" })}
          ${ledgerRow("Paid to you so far", money(t.paid_paise))}
          ${ledgerRow("Due to you now", money(t.due_paise), { hot: true })}
        </div>
      </div>
      <div class="stack stack-l">
        <h2 class="lg-title">How you are paid</h2>
        <ol class="lg-steps">
          <li><strong>A buyer orders your item.</strong> It shows under “Waiting for delivery”: ${money(t.pending_paise)} right now.</li>
          <li><strong>The order is delivered.</strong> The amount moves to “Due to you”.</li>
          <li><strong>The shop pays you.</strong> The owner records the payment and it appears below.</li>
        </ol>
      </div>
    </section>
    <section class="panel panel-flush">
      <div class="panel-head">
        <h2 class="panel-title">Payments you have received</h2>
        <span class="muted">${number(t.payouts.length)} ${plural(t.payouts.length, "payment")}</span>
      </div>
      ${t.payouts.length
        ? html`
          <div class="table-wrap table-bare">
            <table class="table table-stack">
              <thead><tr><th>Date</th><th class="num">Amount</th><th>Note</th></tr></thead>
              <tbody>
                ${t.payouts.map(
                  (payout) => html`
                    <tr>
                      <td class="cell-first" data-label="Date">${dateTime(payout.created_at)}</td>
                      <td class="num" data-label="Amount"><strong>${money(payout.amount_paise)}</strong></td>
                      <td data-label="Note">${payout.note || html`<span class="muted">No note</span>`}</td>
                    </tr>`
                )}
              </tbody>
            </table>
          </div>`
        : emptyState({
            iconName: "wallet",
            title: "No payments yet",
            text: "When the shop pays you, each payment is listed here with its date and note.",
          })}
    </section>`);
}

export async function render(box) {
  const page = { box, data: await get("/api/seller/earnings") };
  live = page;
  paint(page);
  return {
    async refresh() {
      if (live !== page) return;
      try {
        page.data = await get("/api/seller/earnings");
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
