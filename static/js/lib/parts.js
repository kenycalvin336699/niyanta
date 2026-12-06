/*
  Pieces of markup that more than one page uses: item pictures, prices,
  status labels, empty screens, the order timeline and the money summary.
*/

import { html, imageUrl } from "./dom.js";
import { icon } from "./icons.js";
import { money, percent, statusLabel, dateTime } from "./format.js";
import { state, emojiOf } from "./store.js";

/** The item's photo, or the emoji of its category when it has none. */
export function productMedia(product) {
  const url = imageUrl(product.image_url);
  if (url) return html`<img src="${url}" alt="" loading="lazy" decoding="async">`;
  return html`<span aria-hidden="true">${emojiOf(product)}</span>`;
}

export function googleMapsUrl(address, directions = false) {
  const location = address.trim().replace(/\s+/g, " ");
  if (!location) return "";
  const action = directions ? "dir" : "search";
  const params = new URLSearchParams({ api: "1", [directions ? "destination" : "query"]: location });
  return "https://www.google.com/maps/" + action + "/?" + params;
}

export function mapAddressLink(address, { directions = false } = {}) {
  const url = googleMapsUrl(address, directions);
  return url ? html`<a class="btn btn-sm" href="${url}" target="_blank" rel="noopener noreferrer">
    ${icon(directions ? "truck" : "search")} ${directions ? "Google Maps directions" : "View in Google Maps"}
  </a>` : "";
}

export function priceTag(paise, unit, extra = "") {
  return html`<span class="price ${extra}"><span class="price-num">${money(paise)}</span><span class="price-unit">/ ${unit}</span></span>`;
}

export function statusChip(status) {
  return html`<span class="chip chip-dot st-${status}">${statusLabel(status)}</span>`;
}

export function emptyState({ iconName = "inbox", title, text = "", action = "" }) {
  return html`
    <div class="empty">
      <div class="empty-icon">${icon(iconName)}</div>
      <h3>${title}</h3>
      ${text ? html`<p>${text}</p>` : ""}
      ${action}
    </div>`;
}

export function skeletonCards(count = 8) {
  return html`<div class="grid" aria-hidden="true">${Array.from({ length: count }, () => html`<div class="skeleton sk-card"></div>`)}</div>`;
}

/** Items, delivery and total. */
export function gstRow(rate, amount) {
  return rate ? html`<div class="sum-row muted"><span>GST (${percent(rate / 100)})</span><span>${money(amount)}</span></div>` : "";
}

export function totalsRows({ subtotal, fee, gstRate, gst, total }) {
  return html`
    <div class="sum-row muted"><span>Items</span><span>${money(subtotal)}</span></div>
    <div class="sum-row muted"><span>Delivery</span><span>${fee ? money(fee) : "Free"}</span></div>
    ${gstRow(gstRate, gst)}
    <div class="sum-row sum-total"><span>Total</span><span>${money(total)}</span></div>`;
}

/** "Add Rs 1,200 more for free delivery" with a progress bar. */
export function freeDelivery(summary) {
  const config = state.config;
  if (!config || !config.delivery_fee_paise || !config.free_delivery_above_paise || summary.subtotal <= 0) return "";
  if (summary.fee === 0) {
    return html`<div class="free-ship"><strong class="cluster">${icon("truck")} You get free delivery</strong></div>`;
  }
  const percent = Math.max(4, Math.min(100, Math.round((summary.subtotal * 100) / config.free_delivery_above_paise)));
  return html`
    <div class="free-ship">
      <span>Add <strong>${money(summary.toFree)}</strong> more to get free delivery</span>
      <progress class="meter" max="100" value="${percent}" aria-label="Progress to free delivery"></progress>
    </div>`;
}

const STEPS = [
  ["placed", "Placed"],
  ["confirmed", "Confirmed"],
  ["out_for_delivery", "On the way"],
  ["delivered", "Delivered"],
];

/** The four-step progress bar for an order. Cancelled orders do not use it. */
export function orderTimeline(order) {
  const at = {};
  for (const event of order.events || []) {
    if (!at[event.status]) at[event.status] = event.at;
  }
  const index = STEPS.findIndex((step) => step[0] === order.status);
  return html`
    <ol class="timeline" aria-label="Order progress">
      ${STEPS.map(([key, label], position) => {
        const done = order.status === "delivered" || position < index;
        const now = !done && position === index;
        return html`
          <li class="tl-step ${done ? "done" : now ? "now" : ""}" aria-current="${now ? "step" : "false"}">
            <span class="tl-dot">${done ? icon("check") : ""}</span>
            <div class="tl-label">${label}</div>
            <div class="tl-time">${at[key] ? dateTime(at[key]) : ""}</div>
          </li>`;
      })}
    </ol>`;
}

/** What happened to the order, newest last. */
export function orderEvents(order) {
  return html`
    <ul class="events">
      ${(order.events || []).map(
        (event) => html`
          <li class="event">
            <time datetime="${event.at}">${dateTime(event.at)}</time>
            <span><strong>${statusLabel(event.status)}</strong>${event.note ? html` &mdash; ${event.note}` : ""}</span>
          </li>`
      )}
    </ul>`;
}
