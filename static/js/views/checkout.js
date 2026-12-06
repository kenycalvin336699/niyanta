/*
  Checkout: delivery details, how to pay, and a summary of the order.
  Prices and stock are checked again by the server when the order is placed.
*/

import { html, $, mount, onSubmit, onInput, formValues } from "../lib/dom.js";
import { icon } from "../lib/icons.js";
import { post } from "../lib/api.js";
import { state, loadCatalog, loadSession, cartSummary, clearCart, applyProblems, subscribe } from "../lib/store.js";
import { money, quantityText } from "../lib/format.js";
import { emptyState, freeDelivery, totalsRows, mapAddressLink } from "../lib/parts.js";
import { navigate } from "../lib/router.js";
import { busy, formError, setTitle, toast } from "../lib/ui.js";

let problemsToShow = [];

function summaryHtml() {
  const summary = cartSummary();
  return html`
    <div class="panel">
      <div class="panel-head">
        <h2 class="panel-title">Your order</h2>
        <button class="linkish" type="button" data-click="open-cart">Change items</button>
      </div>
      <div class="sum-lines">
        ${summary.lines.map(
          (line) => html`
            <div class="sum-line">
              <span>${line.product.name}</span>
              <strong>${money(line.total_paise)}</strong>
              <span class="muted">${quantityText(line.qty, line.product.unit)} × ${money(line.product.price_paise)}</span>
            </div>`
        )}
      </div>
      <div class="stack">
        ${freeDelivery(summary)}
        <div class="stack stack-s">${totalsRows(summary)}</div>
        <button class="btn btn-primary btn-lg btn-block" type="submit">Place order · ${money(summary.total)}</button>
        <p class="muted center cluster"><span class="cluster">${icon("bolt")}${state.config.delivery_promise}</span></p>
      </div>
    </div>`;
}

function pageHtml() {
  const user = state.user;
  const methods = state.config.payment_methods;
  return html`
    <div class="wrap page">
      <a class="backlink" href="#/">${icon("chevron-left")} Keep shopping</a>
      <div class="page-head"><h1 class="page-title">Checkout</h1></div>
      <form class="checkout" data-submit="place-order" novalidate>
        <div class="stack stack-l">
          ${problemsToShow.length
            ? html`<div class="notice notice-warn" role="alert">${icon("alert")}<div>
                <strong>Your cart was updated.</strong>
                <ul>${problemsToShow.map((problem) => html`<li>${problem.message}</li>`)}</ul>
                <span>Please check the order and place it again.</span>
              </div></div>`
            : ""}
          <section class="panel stack">
            <h2 class="panel-title">Where should we deliver?</h2>
            <div class="cols-2">
              <div class="field">
                <label for="customer_name">Name</label>
                <input class="input" id="customer_name" name="customer_name" autocomplete="name" required maxlength="80" value="${user.name}">
              </div>
              <div class="field">
                <label for="phone">Phone number</label>
                <input class="input" id="phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" required value="${user.phone}" placeholder="98765 43210">
              </div>
            </div>
            <div class="field">
              <label for="address">Delivery address</label>
              <textarea class="textarea" id="address" name="address" rows="3" required maxlength="400" autocomplete="street-address" data-input="checkout-address"
                placeholder="House or shop number, street, area, landmark, PIN code">${user.address}</textarea>
              <div id="checkout-map-link">${mapAddressLink(user.address)}</div>
            </div>
            <div class="field">
              <label for="note">Note for the delivery person <span class="muted">(optional)</span></label>
              <input class="input" id="note" name="note" maxlength="200" placeholder="For example: call when you reach the gate">
            </div>
          </section>
          <section class="panel stack">
            <h2 class="panel-title">How will you pay?</h2>
            <div class="choices" role="radiogroup" aria-label="Payment method">
              ${methods.map(
                (method, index) => html`
                  <label class="choice"><input type="radio" name="payment_method" value="${method}" ${index === 0 ? "checked" : ""}><span>${method}</span></label>`
              )}
            </div>
            <p class="hint">You pay when the order arrives. Nothing is charged online.</p>
          </section>
        </div>
        <aside class="checkout-side" id="summary-slot" aria-label="Order summary">${summaryHtml()}</aside>
      </form>
    </div>`;
}

function emptyHtml() {
  return html`<div class="wrap page">${emptyState({
    iconName: "cart",
    title: "Your cart is empty",
    text: "Add items to your cart, then come back here to place the order.",
    action: html`<a class="btn btn-primary" href="#/">Browse items</a>`,
  })}</div>`;
}

export async function render(ctx) {
  setTitle("Checkout");
  problemsToShow = [];
  mount(ctx.root, html`<div class="wrap page"><div class="skeleton sk-checkout" aria-hidden="true"></div></div>`);
  try {
    await Promise.all([loadCatalog(true), loadSession()]);
  } catch (problem) {
    if (!state.catalog) throw problem;
  }
  const draw = () => mount(ctx.root, cartSummary().lines.length ? pageHtml() : emptyHtml());
  draw();

  const stop = subscribe((topic) => {
    if (topic !== "cart") return;
    const slot = $("#summary-slot");
    if (!cartSummary().lines.length) draw();
    else if (slot) mount(slot, summaryHtml());
  });
  return { cleanup: stop };
}

onSubmit("place-order", async (form) => {
  const values = formValues(form);
  const summary = cartSummary();
  formError(form, "");
  if (!summary.lines.length) {
    formError(form, "Your cart is empty.");
    return;
  }
  const button = $('[type="submit"]', form);
  try {
    const result = await busy(button, () =>
      post("/api/orders", {
        items: summary.lines.map((line) => ({ id: line.product.id, qty: line.qty })),
        expected_total_paise: summary.total,
        customer_name: values.customer_name,
        phone: values.phone,
        address: values.address,
        note: values.note,
        payment_method: values.payment_method,
      })
    );
    clearCart();
    toast("Order placed. Thank you!");
    navigate("/orders/" + result.order.id + "?placed=1", { replace: true });
  } catch (problem) {
    if (problem.code === "total_changed") {
      try {
        await Promise.all([loadCatalog(true), loadSession()]);
        const slot = $("#summary-slot", form);
        if (slot) mount(slot, summaryHtml());
      } catch (refreshProblem) {
        formError(form, refreshProblem.message);
        return;
      }
    }
    if (problem.code === "cart_changed") {
      problemsToShow = problem.data.problems || [];
      applyProblems(problemsToShow);
      try {
        await loadCatalog(true);
      } catch (ignored) {
        /* the notice below is enough */
      }
      const kept = {};
      for (const [key, value] of Object.entries(values)) kept[key] = value;
      mount($("#main"), cartSummary().lines.length ? pageHtml() : emptyHtml());
      const again = $("form.checkout");
      if (again) {
        for (const [key, value] of Object.entries(kept)) {
          const field = again.elements[key];
          if (field && key !== "payment_method") field.value = value;
        }
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
      return;
    }
    formError(form, problem.message);
  }
});

onInput("checkout-address", (input) => {
  const link = $("#checkout-map-link");
  if (link) mount(link, mapAddressLink(input.value));
});
