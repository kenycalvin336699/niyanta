/*
  Small interface helpers: messages ("toasts"), pop-up windows, confirmation
  questions, and a "please wait" state for buttons.
*/

import { html, mount, $ } from "./dom.js";
import { icon } from "./icons.js";
import { state } from "./store.js";

// ---------------------------------------------------------------------------
// Page title
// ---------------------------------------------------------------------------
export function setTitle(text) {
  const site = (state.config && state.config.site_name) || "Shop";
  document.title = text ? text + " · " + site : site;
}

// ---------------------------------------------------------------------------
// Toasts. The holder is a "popover", which sits above open dialogs.
// ---------------------------------------------------------------------------
function raiseToasts(holder) {
  try {
    if (holder.matches(":popover-open")) holder.hidePopover();
    holder.showPopover();
  } catch (problem) {
    /* Very old browsers have no popover; the message still shows in the page. */
  }
}

export function toast(message, options = {}) {
  const holder = $("#toasts");
  if (!holder) return;
  const bad = options.kind === "bad";
  const item = document.createElement("div");
  item.className = "toast" + (bad ? " toast-bad" : "");
  if (bad) item.setAttribute("role", "alert");
  mount(item, html`${icon(bad ? "alert" : "check")}<span class="toast-text">${message}</span>${
    options.action ? html`<button type="button" data-toast-action>${options.action.label}</button>` : ""
  }`);
  // Never pile up more than three messages, and do not repeat the same one.
  for (const old of Array.from(holder.children)) {
    if (old.textContent === item.textContent || holder.children.length >= 3) old.remove();
  }
  holder.append(item);

  const remove = () => {
    item.remove();
    if (!holder.children.length) {
      try {
        holder.hidePopover();
      } catch (problem) {
        /* already hidden */
      }
    }
  };
  if (options.action) {
    $("[data-toast-action]", item).addEventListener("click", () => {
      remove();
      options.action.run();
    });
  }
  raiseToasts(holder);
  const wait = options.timeout || (bad ? 6500 : options.action ? 6000 : 3200);
  setTimeout(remove, wait);
}

export const toastError = (problem) =>
  toast((problem && problem.message) || "Something went wrong. Please try again.", { kind: "bad" });

// ---------------------------------------------------------------------------
// Dialogs
// ---------------------------------------------------------------------------
function wireDialog(dialog) {
  if (dialog.dataset.wired) return;
  dialog.dataset.wired = "1";
  // A click on the dark area outside the window closes it.
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
}

export function showDialog(dialog) {
  wireDialog(dialog);
  if (!dialog.open) dialog.showModal();
}

export function closeDialog(dialog) {
  if (dialog.open) dialog.close();
}

/**
 * The general pop-up window.
 * openModal({ title, body, foot, size: "wide" | "narrow", onClose })
 */
export function openModal({ title, body, foot, size = "", onClose }) {
  const dialog = $("#modal");
  dialog.className = "modal" + (size ? " " + size : "");
  dialog.setAttribute("aria-labelledby", "modal-title");
  mount(dialog, html`
    <div class="dialog-head">
      <h2 class="dialog-title" id="modal-title">${title}</h2>
      <button class="btn btn-ghost btn-icon" type="button" data-click="close-modal" aria-label="Close">${icon("x")}</button>
    </div>
    <div class="dialog-body">${body}</div>
    ${foot ? html`<div class="dialog-foot">${foot}</div>` : ""}`);
  dialog.onclose = () => {
    // A "close" that was queued before this window opened must not close it again.
    if (dialog.open) return;
    dialog.onclose = null;
    if (onClose) onClose();
  };
  showDialog(dialog);
  return dialog;
}

export function closeModal() {
  closeDialog($("#modal"));
}

/** Close the pop-up because the page changed, without running its own "closed" step. */
export function dismissModal() {
  const dialog = $("#modal");
  if (!dialog.open) return;
  dialog.onclose = null;
  dialog.close();
}

/** Ask "are you sure?". Resolves true or false. */
export function confirmDialog({ title, message, confirmLabel = "Yes", cancelLabel = "Cancel", danger = false }) {
  const dialog = $("#confirm");
  return new Promise((resolve) => {
    mount(dialog, html`
      <div class="dialog-head"><h2 class="dialog-title">${title}</h2></div>
      <div class="dialog-body"><p>${message}</p></div>
      <div class="dialog-foot">
        <button class="btn" type="button" data-answer="no">${cancelLabel}</button>
        <button class="btn ${danger ? "btn-danger" : "btn-primary"}" type="button" data-answer="yes">${confirmLabel}</button>
      </div>`);
    let answer = false;
    dialog.onclose = () => {
      if (dialog.open) return;
      dialog.onclose = null;
      resolve(answer);
    };
    dialog.onclick = (event) => {
      const button = event.target.closest("[data-answer]");
      if (button) {
        answer = button.getAttribute("data-answer") === "yes";
        dialog.close();
      } else if (event.target === dialog) {
        dialog.close();
      }
    };
    showDialog(dialog);
    const first = $('[data-answer="no"]', dialog);
    if (first) first.focus();
  });
}

// ---------------------------------------------------------------------------
// Buttons that are waiting for the server
// ---------------------------------------------------------------------------
/** Run a promise while the button shows a spinner and cannot be pressed twice. */
export async function busy(button, work) {
  if (!button) return work();
  if (button.dataset.busy) return undefined;
  button.dataset.busy = "1";
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  const spinner = document.createElement("span");
  spinner.className = "spinner";
  spinner.setAttribute("aria-hidden", "true");
  button.prepend(spinner);
  try {
    return await work();
  } finally {
    spinner.remove();
    delete button.dataset.busy;
    button.removeAttribute("aria-busy");
    button.disabled = false;
  }
}

/** Show a problem inside a form, where the person is looking. */
export function formError(form, message) {
  let box = $("[data-form-error]", form);
  if (!box) {
    box = document.createElement("div");
    box.className = "form-error";
    box.setAttribute("role", "alert");
    box.setAttribute("data-form-error", "");
    const submit = $('[type="submit"]', form);
    if (!submit) form.prepend(box);
    else if (submit.parentElement === form) submit.before(box);
    else submit.parentElement.before(box);
  }
  box.textContent = message || "";
  box.hidden = !message;
  if (message) box.scrollIntoView({ block: "nearest", behavior: "smooth" });
}
