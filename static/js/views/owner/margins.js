/*
  Margins. The owner's margin is added on top of the seller's price. It can be
  set for the whole shop, for a category, or for a single item (on the
  Items & prices page); the most specific one wins. This page also adds,
  renames and deletes categories.
*/

import { html, $, $$, mount, onClick, onInput, onSubmit, formValues } from "../../lib/dom.js";
import { icon } from "../../lib/icons.js";
import { get, put, post, patch, del } from "../../lib/api.js";
import { money, number } from "../../lib/format.js";
import { buyerPrice, percentToBp } from "../../lib/pricing.js";
import { pageHead } from "../../lib/console.js";
import { busy, confirmDialog, openModal, closeModal, formError, toast, toastError } from "../../lib/ui.js";

const EXAMPLE = 100000; // a Rs 1,000 item, in paise
const EMOJI = ["📦", "🧱", "🔩", "🏗️", "🎨", "🚿", "💡", "🪵", "🛠️", "🥛", "🍅", "🍞", "🧴", "🧰"];
let live = null;

/** What is typed in the form right now, so a redraw does not lose it. */
function readDraft() {
  const form = $("#oma-form");
  if (!form) return null;
  const draft = { global: form.elements.global.value, cats: {} };
  for (const input of $$("[data-cat]", form)) draft.cats[input.dataset.cat] = input.value;
  return draft;
}

function row(category, draft) {
  const typed = draft && draft.cats[category.id] !== undefined ? draft.cats[category.id] : null;
  const saved = category.margin_percent === null || category.margin_percent === undefined ? "" : String(category.margin_percent);
  return html`
    <tr>
      <td class="cell-first" data-label="">
        <div class="cell-lead">
          <span class="thumb" data-hue="${category.hue}"><span aria-hidden="true">${category.emoji}</span></span>
          <span class="cell-name"><strong>${category.name}</strong></span>
        </div>
      </td>
      <td class="num" data-label="Items" data-fold-summary="${saved === "" ? "Shop-wide rate" : saved + "% margin"} · ${number(category.products)} items">${number(category.products)}</td>
      <td class="num" data-label="Margin">
        <span class="cell-pct">
          <input class="input input-sm cell-input wide" name="cat-${category.id}" data-cat="${category.id}" inputmode="decimal" value="${typed === null ? saved : typed}" placeholder="Shop-wide" autocomplete="off" aria-label="Margin for ${category.name}, in percent">
        </span>
      </td>
      <td class="num" data-label="A ₹1,000 item sells for" data-example="${category.id}"></td>
      <td class="fit" data-label="">
        <div class="row-actions">
          <button class="btn btn-sm" type="button" data-click="oma-rename" data-id="${category.id}">${icon("edit")} Rename</button>
          <button class="btn btn-sm btn-ghost btn-icon" type="button" data-click="oma-delete" data-id="${category.id}" aria-label="Delete ${category.name}" ${category.products ? html`disabled title="Move or delete its items first"` : ""}>${icon("trash")}</button>
        </div>
      </td>
    </tr>`;
}

function paint(page, draft) {
  const d = page.data;
  mount(page.box, html`
    ${pageHead({
      title: "Margins",
      sub: "Your margin is added on top of what the seller asks. An item's own margin beats its category's, and a category's beats the shop-wide one.",
    })}
    <form class="stack stack-l" id="oma-form" data-submit="oma-save" data-input="oma-input" novalidate>
      <section class="panel">
        <div class="cols-2 align-end">
          <div class="field">
            <label for="oma-global">Shop-wide margin</label>
            <div class="input-group input-group-end">
              <input class="input" id="oma-global" name="global" inputmode="decimal" value="${draft ? draft.global : d.global_margin_percent}" autocomplete="off" aria-describedby="oma-global-hint">
              <span class="input-affix" aria-hidden="true">%</span>
            </div>
            <span class="hint" id="oma-global-hint">Used for every item whose category has no margin of its own.</span>
          </div>
          <div class="calc" data-example="global" aria-live="polite"></div>
        </div>
      </section>
      <section class="panel panel-flush">
        <div class="panel-head">
          <h2 class="panel-title">Category margins</h2>
          <span class="muted">Leave a box empty to use the shop-wide margin</span>
        </div>
        <div class="table-wrap table-bare">
          <table data-android-fold class="table table-stack">
            <thead>
              <tr><th>Category</th><th class="num">Items</th><th class="num">Margin</th><th class="num">A ₹1,000 item sells for</th><th class="fit"><span class="vh">Actions</span></th></tr>
            </thead>
            <tbody>${d.categories.map((category) => row(category, draft))}</tbody>
          </table>
        </div>
      </section>
      <div class="form-error" data-form-error role="alert" hidden></div>
      <div><button class="btn btn-primary btn-lg" type="submit">${icon("check")} Save margins</button></div>
    </form>

    <section class="panel stack">
      <h2 class="panel-title">Add a category</h2>
      <form class="stack" data-submit="oma-add" novalidate>
        <div class="add-category">
          <div class="field">
            <label for="oma-new-emoji">Icon</label>
            <input class="input emoji-input" id="oma-new-emoji" name="emoji" maxlength="8" value="📦" autocomplete="off">
          </div>
          <div class="field grow">
            <label for="oma-new-name">Name</label>
            <input class="input" id="oma-new-name" name="name" maxlength="40" required autocomplete="off">
          </div>
          <button class="btn btn-primary" type="submit">${icon("plus")} Add category</button>
        </div>
        <div class="emoji-row" role="group" aria-label="Pick an icon">
          ${EMOJI.map((emoji) => html`<button class="emoji-pick" type="button" data-click="oma-emoji" data-emoji="${emoji}" aria-label="Use ${emoji}">${emoji}</button>`)}
        </div>
        <div class="form-error" data-form-error role="alert" hidden></div>
      </form>
    </section>`);
  refreshExamples();
}

/** Show what a Rs 1,000 item would sell for with the margins typed in. */
function refreshExamples() {
  const page = live;
  const form = $("#oma-form");
  if (!page || !form) return;
  const roundUp = page.data.round_up;
  const globalBp = percentToBp(form.elements.global.value);
  const globalBox = $('[data-example="global"]', form);
  if (globalBp === null) {
    form.elements.global.setAttribute("aria-invalid", "true");
    mount(globalBox, html`<span>Type a margin from 0 to 200, like 10 or 12.5.</span>`);
  } else {
    form.elements.global.removeAttribute("aria-invalid");
    const buyer = buyerPrice(EXAMPLE, globalBp, roundUp);
    mount(globalBox, html`
      <strong>A ₹1,000 item sells for ${money(buyer)}</strong>
      <span>That is ${money(buyer - EXAMPLE)} for you on every ₹1,000 you pay a seller.</span>`);
  }
  for (const input of $$("[data-cat]", form)) {
    const cell = $('[data-example="' + input.dataset.cat + '"]', form);
    const text = input.value.trim();
    const bp = text === "" ? globalBp : percentToBp(text);
    if (bp === null) {
      if (text !== "") input.setAttribute("aria-invalid", "true");
      cell.textContent = "–";
      continue;
    }
    input.removeAttribute("aria-invalid");
    cell.textContent = money(buyerPrice(EXAMPLE, bp, roundUp)) + (text === "" ? " (shop-wide)" : "");
  }
}

export async function render(box) {
  const page = { box, data: await get("/api/admin/pricing") };
  live = page;
  paint(page, null);
  return {
    cleanup() {
      if (live === page) live = null;
    },
  };
}

onInput("oma-input", () => refreshExamples());

function invalid(form, element, message) {
  for (const old of form.querySelectorAll('[aria-invalid="true"]')) old.removeAttribute("aria-invalid");
  element.setAttribute("aria-invalid", "true");
  element.focus();
  formError(form, message);
}

onSubmit("oma-save", async (form) => {
  const page = live;
  if (!page) return;
  formError(form, "");
  const globalText = form.elements.global.value.trim();
  if (percentToBp(globalText) === null) {
    invalid(form, form.elements.global, "The shop-wide margin must be a number from 0 to 200, like 10 or 12.5.");
    return;
  }
  const categories = {};
  for (const input of $$("[data-cat]", form)) {
    const text = input.value.trim();
    if (text !== "" && percentToBp(text) === null) {
      invalid(form, input, "Each margin must be a number from 0 to 200, like 10 or 12.5, or empty.");
      return;
    }
    categories[input.dataset.cat] = text;
  }
  try {
    const data = await busy($('[type="submit"]', form), () => put("/api/admin/pricing", { global_margin_percent: globalText, categories }));
    if (!data || live !== page) return;
    page.data = data;
    paint(page, null);
    toast("Margins saved.");
  } catch (problem) {
    formError(form, problem.message);
  }
});

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------
onClick("oma-emoji", (button) => {
  const input = $("#oma-new-emoji");
  if (input) {
    input.value = button.dataset.emoji;
    $("#oma-new-name").focus();
  }
});

onSubmit("oma-add", async (form) => {
  const page = live;
  if (!page) return;
  const values = formValues(form);
  const name = String(values.name || "").trim();
  formError(form, "");
  if (!name) {
    form.elements.name.focus();
    formError(form, "Please type a name for the category.");
    return;
  }
  try {
    const draft = readDraft();
    const data = await busy($('[type="submit"]', form), () => post("/api/admin/categories", { name, emoji: String(values.emoji || "").trim() }));
    if (!data || live !== page) return;
    page.data = data;
    paint(page, draft);
    toast("Category added.");
    const field = $("#oma-new-name");
    if (field) field.focus();
  } catch (problem) {
    formError(form, problem.message);
  }
});

onClick("oma-rename", (button) => {
  const page = live;
  if (!page) return;
  const category = page.data.categories.find((entry) => entry.id === Number(button.dataset.id));
  if (!category) return;
  openModal({
    title: "Rename category",
    size: "narrow",
    body: html`
      <form id="oma-rename-form" class="stack" data-submit="oma-rename-save" data-id="${category.id}" novalidate>
        <div class="add-category">
          <div class="field">
            <label for="oma-edit-emoji">Icon</label>
            <input class="input emoji-input" id="oma-edit-emoji" name="emoji" maxlength="8" value="${category.emoji}" autocomplete="off">
          </div>
          <div class="field grow">
            <label for="oma-edit-name">Name</label>
            <input class="input" id="oma-edit-name" name="name" maxlength="40" required value="${category.name}" autocomplete="off">
          </div>
        </div>
        <div class="form-error" data-form-error role="alert" hidden></div>
      </form>`,
    foot: html`
      <button class="btn" type="button" data-click="close-modal">Cancel</button>
      <button class="btn btn-primary" type="submit" form="oma-rename-form">${icon("check")} Save</button>`,
  });
  const name = $("#oma-edit-name");
  if (name) name.select();
});

onSubmit("oma-rename-save", async (form) => {
  const page = live;
  if (!page) return;
  const values = formValues(form);
  const name = String(values.name || "").trim();
  formError(form, "");
  if (!name) {
    form.elements.name.focus();
    formError(form, "Please type a name for the category.");
    return;
  }
  try {
    const draft = readDraft();
    const button = document.querySelector('button[form="oma-rename-form"]');
    const data = await busy(button, () => patch("/api/admin/categories/" + form.dataset.id, { name, emoji: String(values.emoji || "").trim() }));
    if (!data) return;
    closeModal();
    if (live !== page) return;
    page.data = data;
    paint(page, draft);
    toast("Category saved.");
  } catch (problem) {
    formError(form, problem.message);
  }
});

onClick("oma-delete", async (button) => {
  const page = live;
  if (!page) return;
  const category = page.data.categories.find((entry) => entry.id === Number(button.dataset.id));
  if (!category) return;
  const sure = await confirmDialog({
    title: "Delete this category?",
    message: "“" + category.name + "” will be removed. It has no items, so nothing else changes.",
    confirmLabel: "Delete category",
    danger: true,
  });
  if (!sure || live !== page) return;
  try {
    const draft = readDraft();
    const data = await busy(button, () => del("/api/admin/categories/" + category.id));
    if (!data || live !== page) return;
    page.data = data;
    paint(page, draft);
    toast("Category deleted.");
  } catch (problem) {
    toastError(problem);
  }
});
