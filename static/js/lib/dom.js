/*
  Tiny helpers for building pages safely.

  html`...` escapes every value you put into it. Only text that was itself
  built with html`` is trusted, so an item named "<script>" is shown as plain
  text and never runs.
*/

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "`": "&#96;" };

export class Safe {
  constructor(text) {
    this.text = text;
  }
  toString() {
    return this.text;
  }
}

export function esc(value) {
  return String(value).replace(/[&<>"'`]/g, (char) => ESCAPES[char]);
}

function part(value) {
  if (value === null || value === undefined || value === false || value === true) return "";
  if (value instanceof Safe) return value.text;
  if (Array.isArray(value)) return value.map(part).join("");
  return esc(value);
}

export function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i += 1) out += part(values[i]) + strings[i + 1];
  return new Safe(out);
}

/** Mark text as already safe. Only use it for markup you wrote yourself. */
export const raw = (text) => new Safe(text);

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

export function mount(element, content) {
  const android = document.documentElement.classList.contains("android");
  element.innerHTML = part(content);
  if (!android) return;
  for (const [tableIndex, table] of $$("table[data-android-fold]", element).entries()) {
    for (const [rowIndex, row] of $$(".cell-first", table).entries()) {
      row.parentElement.classList.add("android-fold-closed");
      const title = row.textContent.trim();
      const label = row.parentElement.querySelector("[data-fold-label]")?.textContent.trim();
      const summary = row.parentElement.querySelector("[data-fold-summary]")?.dataset.foldSummary;
      const key = tableIndex + ":" + rowIndex + ":" + title + ":" + (label || "");
      row.insertAdjacentHTML("beforeend", String(html`
        ${label ? html`<span class="android-fold-label">${label}</span>` : ""}
        ${summary ? html`<small class="android-fold-summary">${summary}</small>` : ""}
        <button class="android-fold" type="button" data-click="android-fold" data-id="${key}"
          aria-expanded="false" aria-label="${label ? title + " · " + label : title} details">
          <span aria-hidden="true"></span>
        </button>`));
    }
  }
}

/** Links and photos that come from data must pass through these. */
export function safeHref(url) {
  const text = String(url || "");
  return /^(#|\/(?!\/)|https:\/\/|mailto:|tel:)/i.test(text) ? text : "#";
}

export function imageUrl(url) {
  const text = String(url || "");
  return /^(\/uploads\/[0-9a-f]{32}\.(png|jpe?g|gif|webp)|https:\/\/[^\s"'<>]+)$/i.test(text) ? text : "";
}

// ---------------------------------------------------------------------------
// Events. Pages never use inline onclick (the security policy forbids it).
// Instead, markup carries data-click="name", and a handler is registered once.
// ---------------------------------------------------------------------------
const handlers = { click: new Map(), submit: new Map(), input: new Map(), change: new Map() };

export const onClick = (name, fn) => handlers.click.set(name, fn);
export const onSubmit = (name, fn) => handlers.submit.set(name, fn);
export const onInput = (name, fn) => handlers.input.set(name, fn);
export const onChange = (name, fn) => handlers.change.set(name, fn);

function dispatch(type, attribute, event) {
  const target = event.target;
  if (!(target instanceof Element)) return;
  const element = target.closest("[" + attribute + "]");
  if (!element) return;
  if (element.disabled || element.getAttribute("aria-disabled") === "true") return;
  const handler = handlers[type].get(element.getAttribute(attribute));
  if (!handler) return;
  if (type === "click" && element.tagName === "A") {
    // Let the browser handle "open in new tab" clicks on real links.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  }
  if (type === "submit" || (type === "click" && (element.tagName === "A" || element.tagName === "BUTTON"))) {
    event.preventDefault();
  }
  handler(element, event);
}

let started = false;
export function startEvents() {
  if (started) return;
  started = true;
  document.addEventListener("click", (event) => dispatch("click", "data-click", event));
  document.addEventListener("submit", (event) => dispatch("submit", "data-submit", event));
  document.addEventListener("input", (event) => dispatch("input", "data-input", event));
  document.addEventListener("change", (event) => dispatch("change", "data-change", event));
}

/** Read a form into a plain object. */
export function formValues(form) {
  const values = {};
  for (const element of form.elements) {
    if (!element.name || element.disabled) continue;
    if (element.type === "checkbox") values[element.name] = element.checked;
    else if (element.type === "radio") {
      if (element.checked) values[element.name] = element.value;
    } else if (element.type !== "submit" && element.type !== "button") values[element.name] = element.value;
  }
  return values;
}

export function debounce(fn, wait) {
  let timer = 0;
  const wrapped = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
  wrapped.cancel = () => clearTimeout(timer);
  return wrapped;
}

/**
 * Redraw part of a page and put the keyboard focus back where it was,
 * so pressing "+" twice with the keyboard keeps working.
 */
export function remount(element, content) {
  const active = document.activeElement;
  let spot = null;
  if (active && element.contains(active)) {
    spot = {
      click: active.getAttribute("data-click"),
      change: active.getAttribute("data-change"),
      id: active.getAttribute("data-id"),
      name: active.getAttribute("name"),
      tag: active.tagName,
    };
  }
  mount(element, content);
  if (!spot) return;
  let selector = null;
  if (spot.click) selector = '[data-click="' + spot.click + '"]';
  else if (spot.change) selector = '[data-change="' + spot.change + '"]';
  else if (spot.name) selector = '[name="' + spot.name + '"]';
  if (!selector) return;
  const candidates = Array.from(element.querySelectorAll(selector));
  const match = candidates.find((item) => item.getAttribute("data-id") === spot.id) || (spot.id ? null : candidates[0]);
  if (match && !match.disabled) {
    match.focus({ preventScroll: true });
    if (match.tagName === "INPUT" && match.type === "text") match.select();
  }
}

onClick("android-fold", (button) => {
  const closed = button.closest("tr").classList.toggle("android-fold-closed");
  button.setAttribute("aria-expanded", String(!closed));
});
