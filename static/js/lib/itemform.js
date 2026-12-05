/*
  The "Add an item" / "Edit item" window, used by sellers and by the owner.

  Sellers type the price they want to be paid. The owner types the seller's
  price and can give the item its own margin; the window then shows what buyers
  will pay, using the same price rule as the server.
*/

import { html, $, mount, onClick, onSubmit, onInput, onChange, formValues, imageUrl } from "./dom.js";
import { icon } from "./icons.js";
import { api, post, put } from "./api.js";
import { state } from "./store.js";
import { money } from "./format.js";
import { buyerPrice, percentToBp, bpToPercent } from "./pricing.js";
import { busy, formError, toast, closeModal } from "./ui.js";
import { rupeesToPaise, paiseToRupees, wholeNumber } from "./console.js";

const MAX_PHOTO_BYTES = 4 * 1024 * 1024;
let current = null;

/**
 * Everything routedModal.show() needs to open the window.
 * options: { role: "seller" | "admin", product?, categories, sellers?, pricing?, onSaved(product, isNew) }
 *   categories  [{ id, name, emoji }]
 *   sellers     [{ id, name }]                         (owner only)
 *   pricing     { global_margin_percent, round_up, categories: [{ id, name, margin_percent }] } (owner only)
 */
export function itemFormConfig(options) {
  current = options;
  const product = options.product || null;
  return {
    title: product ? "Edit item" : "Add an item",
    body: formBody(options),
    foot: html`
      <button class="btn" type="button" data-click="con-item-cancel">Cancel</button>
      <button class="btn btn-primary" type="submit" form="item-form">${icon("check")} ${product ? "Save changes" : "Add item"}</button>`,
    onClose: () => {
      current = null;
    },
  };
}

/** Call after the window is on screen: fills the price note and puts the cursor in the first box. */
export function itemFormOpened() {
  const form = $("#item-form");
  if (!form) return;
  updateCalc(form);
  if (!current || !current.product) {
    const name = form.elements.name;
    if (name) name.focus();
  }
}

function formBody(options) {
  const owner = options.role === "admin";
  const product = options.product;
  const units = state.config.units;
  const unit = product ? product.unit : units[0];
  const unitList = units.includes(unit) ? units : [unit].concat(units);
  const categoryId = product ? product.category_id : options.categories.length ? options.categories[0].id : 0;
  const price = product ? paiseToRupees(owner ? product.seller_price_paise : product.price_paise) : "";
  const photo = product ? product.image_url : "";
  const own = product && product.margin_override_percent !== null && product.margin_override_percent !== undefined;
  const noun = state.config.noun;

  return html`
    <form id="item-form" class="stack stack-l" data-submit="con-item-save" data-input="con-item-input" novalidate>
      <div class="photo">
        <div class="photo-box" data-photo-box>${imageUrl(photo) ? html`<img src="${photo}" alt="Photo preview">` : icon("image")}</div>
        <div class="photo-tools">
          <div class="cluster">
            <input class="vh" id="item-photo" type="file" accept="image/png,image/jpeg,image/gif,image/webp" data-change="con-photo">
            <label class="btn btn-sm" for="item-photo">${icon("upload")} <span data-photo-word>${imageUrl(photo) ? "Change photo" : "Upload photo"}</span></label>
            <button class="btn btn-sm btn-ghost" type="button" data-click="con-photo-clear" data-photo-remove ${imageUrl(photo) ? "" : "hidden"}>Remove</button>
          </div>
          <p class="hint">PNG, JPG, GIF or WebP, up to 4 MB. A square photo looks best. Without a photo, the category icon is shown.</p>
          <details class="photo-link">
            <summary class="hint">Use a web link instead</summary>
            <input class="input input-sm" name="image_url" type="url" inputmode="url" maxlength="500" value="${photo}" placeholder="https://" aria-label="Photo link" autocomplete="off">
          </details>
        </div>
      </div>

      <div class="form-grid">
        <div class="field full">
          <label for="item-name">Name of the ${noun}</label>
          <input class="input" id="item-name" name="name" maxlength="100" required value="${product ? product.name : ""}" autocomplete="off">
        </div>
        <div class="field">
          <label for="item-category">Category</label>
          <select class="select" id="item-category" name="category_id">
            ${options.categories.map((category) => html`<option value="${category.id}" ${category.id === categoryId ? "selected" : ""}>${category.emoji} ${category.name}</option>`)}
          </select>
        </div>
        <div class="field">
          <label for="item-spec">Size or grade <span class="hint">(optional)</span></label>
          <input class="input" id="item-spec" name="spec" maxlength="60" value="${product ? product.spec : ""}" autocomplete="off">
        </div>

        ${owner
          ? html`
        <div class="field full">
          <label for="item-seller">Sold by</label>
          ${product
            ? html`<input class="input" id="item-seller" value="${product.seller_shop}" readonly><span class="hint">The seller of an existing item cannot be changed.</span>`
            : html`<select class="select" id="item-seller" name="seller_id">${options.sellers.map((seller) => html`<option value="${seller.id}">${seller.name}</option>`)}</select>`}
        </div>`
          : ""}

        <div class="field">
          <label for="item-price">${owner ? "Price paid to the seller" : "Your price"}</label>
          <div class="input-group">
            <span class="input-affix" aria-hidden="true">₹</span>
            <input class="input" id="item-price" name="price" inputmode="decimal" value="${price}" placeholder="0" autocomplete="off" aria-describedby="item-price-hint">
          </div>
          <span class="hint" id="item-price-hint">${owner ? "For one unit. The margin is added on top." : "What you receive for one unit. The shop sets the price buyers see."}</span>
        </div>
        <div class="field">
          <label for="item-unit">Sold by the</label>
          <select class="select" id="item-unit" name="unit">
            ${unitList.map((entry) => html`<option ${entry === unit ? "selected" : ""}>${entry}</option>`)}
          </select>
        </div>

        ${owner
          ? html`
        <div class="field">
          <label for="item-margin">Margin for this item <span class="hint">(optional)</span></label>
          <div class="input-group input-group-end">
            <input class="input" id="item-margin" name="margin_percent" inputmode="decimal" value="${own ? product.margin_override_percent : ""}" placeholder="Same as category" autocomplete="off">
            <span class="input-affix" aria-hidden="true">%</span>
          </div>
          <span class="hint">Leave empty to use the category or shop-wide margin.</span>
        </div>`
          : ""}
        <div class="field">
          <label for="item-stock">In stock</label>
          <input class="input" id="item-stock" name="stock" type="number" inputmode="numeric" min="0" max="1000000" step="1" value="${product ? product.stock : 0}">
        </div>

        ${owner ? html`<div class="calc full" data-calc aria-live="polite"></div>` : ""}

        <div class="field full">
          <label for="item-description">Description <span class="hint">(optional)</span></label>
          <textarea class="textarea" id="item-description" name="description" maxlength="500" rows="3">${product ? product.description : ""}</textarea>
        </div>
        <div class="full">
          <label class="switch">
            <input type="checkbox" name="is_active" ${!product || product.is_active ? "checked" : ""}>
            <span class="track" aria-hidden="true"></span>
            <span>Show in the shop</span>
          </label>
        </div>
      </div>
      <div class="form-error" data-form-error role="alert" hidden></div>
    </form>`;
}

// ---------------------------------------------------------------------------
// What buyers will pay (owner only)
// ---------------------------------------------------------------------------
function updateCalc(form) {
  const box = $("[data-calc]", form);
  if (!box || !current || current.role !== "admin") return;
  const values = formValues(form);
  const pricing = current.pricing;
  const paise = rupeesToPaise(values.price);
  if (paise === null || paise < 1) {
    mount(box, html`<span>Type the seller's price to see what buyers will pay.</span>`);
    return;
  }
  const typed = String(values.margin_percent || "").trim();
  const category = pricing.categories.find((entry) => entry.id === Number(values.category_id));
  let bp;
  let source;
  if (typed !== "") {
    bp = percentToBp(typed);
    if (bp === null) {
      mount(box, html`<span>The margin must be a number from 0 to 200, like 12 or 12.5.</span>`);
      return;
    }
    source = "set on this item";
  } else if (category && category.margin_percent !== null && category.margin_percent !== undefined) {
    bp = Math.round(category.margin_percent * 100);
    source = "from " + category.name;
  } else {
    bp = Math.round(pricing.global_margin_percent * 100);
    source = "shop-wide";
  }
  const buyer = buyerPrice(paise, bp, pricing.round_up);
  mount(box, html`
    <strong>Buyers pay ${money(buyer)} per ${values.unit}</strong>
    <span>Seller gets ${money(paise)} · your margin ${money(buyer - paise)} (${bpToPercent(bp)}%, ${source})</span>`);
}

function updatePhoto(form) {
  const url = imageUrl(String(form.elements.image_url.value || "").trim());
  mount($("[data-photo-box]", form), url ? html`<img src="${url}" alt="Photo preview">` : icon("image"));
  const remove = $("[data-photo-remove]", form);
  if (remove) remove.hidden = !url;
  const word = $("[data-photo-word]", form);
  if (word) word.textContent = url ? "Change photo" : "Upload photo";
}

onInput("con-item-input", (form, event) => {
  if (event.target && event.target.removeAttribute) event.target.removeAttribute("aria-invalid");
  updateCalc(form);
  if (event.target && event.target.name === "image_url") updatePhoto(form);
});

onClick("con-item-cancel", () => closeModal());

onClick("con-photo-clear", (button) => {
  const form = button.closest("form");
  form.elements.image_url.value = "";
  updatePhoto(form);
});

onChange("con-photo", async (input) => {
  const file = input.files && input.files[0];
  input.value = "";
  if (!file) return;
  const form = input.closest("form");
  if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) {
    formError(form, "Please choose a PNG, JPG, GIF or WebP photo.");
    return;
  }
  if (file.size > MAX_PHOTO_BYTES) {
    formError(form, "That photo is bigger than 4 MB. Please choose a smaller one.");
    return;
  }
  formError(form, "");
  const box = $("[data-photo-box]", form);
  box.classList.add("is-busy");
  form.dataset.uploading = "1";
  try {
    const result = await api("POST", "/api/upload", undefined, { raw: file, contentType: file.type });
    form.elements.image_url.value = result.url;
    updatePhoto(form);
  } catch (problem) {
    formError(form, problem.message);
  } finally {
    box.classList.remove("is-busy");
    delete form.dataset.uploading;
  }
});

// ---------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------
function complain(form, field, message) {
  for (const old of form.querySelectorAll('[aria-invalid="true"]')) old.removeAttribute("aria-invalid");
  const element = form.elements[field];
  if (element) {
    element.setAttribute("aria-invalid", "true");
    element.focus();
  }
  formError(form, message);
}

onSubmit("con-item-save", async (form) => {
  if (!current) return;
  const owner = current.role === "admin";
  const product = current.product || null;
  if (form.dataset.uploading) {
    formError(form, "Please wait a moment: the photo is still uploading.");
    return;
  }
  const values = formValues(form);
  formError(form, "");

  const name = String(values.name || "").trim();
  if (name.length < 2) return complain(form, "name", "Please type the name (at least 2 letters).");
  const paise = rupeesToPaise(values.price);
  if (paise === null || paise < 1) return complain(form, "price", "Type the price as a number, like 450 or 450.50.");
  const stock = wholeNumber(values.stock, 0, 1000000);
  if (stock === null) return complain(form, "stock", "Stock must be a whole number from 0 to 1,000,000.");
  const photo = String(values.image_url || "").trim();
  if (photo && !imageUrl(photo)) return complain(form, "image_url", "The photo link must start with https://");
  const margin = String(values.margin_percent || "").trim();
  if (owner && margin !== "" && percentToBp(margin) === null) {
    return complain(form, "margin_percent", "The margin must be a number from 0 to 200, like 12 or 12.5.");
  }

  const payload = {
    name,
    category_id: Number(values.category_id),
    spec: String(values.spec || "").trim(),
    description: String(values.description || "").trim(),
    unit: values.unit,
    stock,
    image_url: photo,
    is_active: !!values.is_active,
  };
  if (owner) {
    payload.seller_price_paise = paise;
    payload.margin_percent = margin;
    if (!product) payload.seller_id = Number(values.seller_id);
  } else {
    payload.price_paise = paise;
  }

  const base = owner ? "/api/admin/products" : "/api/seller/products";
  const button = document.querySelector('button[form="item-form"]');
  const saved = current;
  try {
    const result = await busy(button, () => (product ? put(base + "/" + product.id, payload) : post(base, payload)));
    if (!result) return;
    toast(product ? "Changes saved." : "Item added.");
    saved.onSaved(result.product, !product);
    closeModal();
  } catch (problem) {
    formError(form, problem.message);
  }
});
