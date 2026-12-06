/*
  Shop settings: the name and wording on the site, delivery charges, the
  low-stock warning and how prices are rounded. The kind of shop (building
  materials or groceries) is chosen once when the shop is first started.
*/

import { html, mount, onSubmit, formValues } from "../../lib/dom.js";
import { icon } from "../../lib/icons.js";
import { get, put } from "../../lib/api.js";
import { loadSession } from "../../lib/store.js";
import { pageHead, rupeesToPaise, paiseToRupees, wholeNumber } from "../../lib/console.js";
import { busy, formError, toast } from "../../lib/ui.js";

import { percentToBp } from "../../lib/pricing.js";

let live = null;

const PROFILE_WORDS = { materials: "Building materials", grocery: "Groceries" };

function paint(page) {
  const s = page.settings;
  mount(page.box, html`
    ${pageHead({ title: "Settings", sub: "The words on your site, delivery charges and how prices and stock warnings work." })}
    <form class="stack stack-l" id="oset-form" data-submit="oset-save" novalidate>
      <section class="panel stack stack-l">
        <h2 class="panel-title">Your shop</h2>
        <div class="form-grid">
          <div class="field">
            <label for="oset-name">Shop name</label>
            <input class="input" id="oset-name" name="site_name" maxlength="40" required value="${s.site_name}" autocomplete="off">
            <span class="hint">Shown in the header, the footer and the browser tab.</span>
          </div>
          <div class="field">
            <label for="oset-board">Title of the rate board</label>
            <input class="input" id="oset-board" name="board_title" maxlength="30" required value="${s.board_title}" autocomplete="off">
            <span class="hint">The dark board at the top of the home page.</span>
          </div>
          <div class="field full">
            <label for="oset-tagline">Tagline</label>
            <input class="input" id="oset-tagline" name="tagline" maxlength="80" value="${s.tagline}" autocomplete="off">
          </div>
          <div class="field full">
            <label for="oset-promise">Delivery promise</label>
            <input class="input" id="oset-promise" name="delivery_promise" maxlength="60" value="${s.delivery_promise}" autocomplete="off">
            <span class="hint">For example “Delivery in 30–60 minutes”. Promise only what you can keep.</span>
          </div>
        </div>
      </section>

      <section class="panel stack stack-l">
        <h2 class="panel-title">Delivery</h2>
        <div class="form-grid">
          <div class="field">
            <label for="oset-fee">Delivery fee</label>
            <div class="input-group">
              <span class="input-affix" aria-hidden="true">₹</span>
              <input class="input" id="oset-fee" name="fee" inputmode="decimal" value="${paiseToRupees(s.delivery_fee_paise)}" autocomplete="off">
            </div>
            <span class="hint">Charged on every order. Use 0 to make delivery always free.</span>
          </div>
          <div class="field">
            <label for="oset-free">Free delivery on orders above</label>
            <div class="input-group">
              <span class="input-affix" aria-hidden="true">₹</span>
              <input class="input" id="oset-free" name="free_above" inputmode="decimal" value="${paiseToRupees(s.free_delivery_above_paise)}" autocomplete="off">
            </div>
            <span class="hint">Use 0 if you do not offer free delivery.</span>
          </div>
        </div>
      </section>

      <section class="panel stack stack-l">
        <h2 class="panel-title">Prices and stock</h2>
        <div class="field">
          <label for="oset-gst">GST rate (%)</label>
          <input class="input" id="oset-gst" name="gst_rate" inputmode="decimal" value="${(s.gst_rate_bp || 0) / 100}" autocomplete="off">
          <span class="hint">Applied to the item subtotal after markup. Set to 0 to turn it off.</span>
        </div>
        <div class="form-grid">
          <div class="field">
            <label for="oset-low">Warn me when stock falls to</label>
            <input class="input" id="oset-low" name="low_stock_threshold" type="number" inputmode="numeric" min="0" max="100000" step="1" value="${s.low_stock_threshold}">
            <span class="hint">Items at or below this number are marked “Low” for you and for their seller.</span>
          </div>
          <div class="field">
            <span class="label">Rounding</span>
            <label class="switch">
              <input type="checkbox" name="round_up" ${s.round_up ? "checked" : ""}>
              <span class="track" aria-hidden="true"></span>
              <span>Round buyer prices up to the next rupee</span>
            </label>
            <span class="hint">Keeps prices tidy, with no paise. Your margin is never lower than you set.</span>
          </div>
        </div>
      </section>

      <div class="form-error" data-form-error role="alert" hidden></div>
      <div><button class="btn btn-primary btn-lg" type="submit">${icon("check")} Save settings</button></div>
    </form>

    <section class="panel stack">
      <h2 class="panel-title">About this shop</h2>
      <dl class="cols-2">
        <div class="kv"><dt>Kind of shop</dt><dd>${PROFILE_WORDS[s.profile] || s.profile}</dd></div>
        <div class="kv"><dt>Demo data</dt><dd>${s.demo ? "On: sample sellers, items and orders were added" : "Off"}</dd></div>
      </dl>
      <p class="hint">The kind of shop is chosen when the site is first started and is not changed from this page. See the manual to start a fresh shop of the other kind.</p>
    </section>`);
}

export async function render(box) {
  const page = { box, settings: (await get("/api/admin/settings")).settings };
  live = page;
  paint(page);
  return {
    cleanup() {
      if (live === page) live = null;
    },
  };
}

function complain(form, field, message) {
  for (const old of form.querySelectorAll('[aria-invalid="true"]')) old.removeAttribute("aria-invalid");
  const element = form.elements[field];
  if (element) {
    element.setAttribute("aria-invalid", "true");
    element.focus();
  }
  formError(form, message);
}

onSubmit("oset-save", async (form) => {
  const page = live;
  if (!page) return;
  const values = formValues(form);
  formError(form, "");

  const siteName = String(values.site_name || "").trim();
  if (!siteName) return complain(form, "site_name", "Please type a shop name.");
  const boardTitle = String(values.board_title || "").trim();
  if (!boardTitle) return complain(form, "board_title", "Please type a title for the rate board.");
  const fee = rupeesToPaise(values.fee);
  if (fee === null) return complain(form, "fee", "Type the delivery fee as a number, like 40 or 0.");
  const freeAbove = rupeesToPaise(values.free_above);
  if (freeAbove === null) return complain(form, "free_above", "Type the free-delivery amount as a number, like 5000 or 0.");
  const low = wholeNumber(values.low_stock_threshold, 0, 100000);
  if (low === null) return complain(form, "low_stock_threshold", "The stock warning must be a whole number from 0 to 100,000.");

  const gstRate = percentToBp(values.gst_rate);
  if (gstRate === null || gstRate > 10000) return complain(form, "gst_rate", "Enter a GST rate between 0 and 100, with up to two decimal places.");

  const payload = {
    gst_rate_bp: gstRate,
    site_name: siteName,
    tagline: String(values.tagline || "").trim(),
    delivery_promise: String(values.delivery_promise || "").trim(),
    board_title: boardTitle,
    delivery_fee_paise: fee,
    free_delivery_above_paise: freeAbove,
    low_stock_threshold: low,
    round_up: !!values.round_up,
  };
  try {
    const result = await busy(form.querySelector('[type="submit"]'), () => put("/api/admin/settings", payload));
    if (!result || live !== page) return;
    page.settings = result.settings;
    // The header, footer and shop read the settings from the session, so refresh it.
    await loadSession();
    toast("Settings saved.");
    if (live === page) paint(page);
  } catch (problem) {
    formError(form, problem.message);
  }
});
