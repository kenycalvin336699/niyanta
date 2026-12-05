/*
  Showing numbers and dates. Money is always whole paise inside the program
  (Rs 125.50 is 12550) and is only turned into text here.
*/

/** 1234567 -> "12,34,567" (the Indian way of grouping digits) */
export function groupIndian(value) {
  const digits = String(Math.abs(Math.trunc(value)));
  if (digits.length <= 3) return digits;
  const last = digits.slice(-3);
  const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return rest + "," + last;
}

/** 12550 -> "₹125.50", 125000 -> "₹1,250" */
export function money(paise) {
  const amount = Math.round(Number(paise) || 0);
  const abs = Math.abs(amount);
  const rupees = Math.floor(abs / 100);
  const rest = abs % 100;
  const text = "₹" + groupIndian(rupees) + (rest ? "." + String(rest).padStart(2, "0") : "");
  return amount < 0 ? "−" + text : text;
}

/** For tight spaces such as chart labels: 1250000 -> "₹12.5k" */
export function moneyShort(paise) {
  const rupees = Math.round(Number(paise) || 0) / 100;
  const abs = Math.abs(rupees);
  const sign = rupees < 0 ? "−" : "";
  if (abs >= 10000000) return sign + "₹" + trim(abs / 10000000) + "Cr";
  if (abs >= 100000) return sign + "₹" + trim(abs / 100000) + "L";
  if (abs >= 1000) return sign + "₹" + trim(abs / 1000) + "k";
  return sign + "₹" + Math.round(abs);
}

function trim(value) {
  return String(Math.round(value * 10) / 10);
}

export const number = (value) => groupIndian(value);

export function percent(value) {
  if (value === null || value === undefined) return "";
  return String(Math.round(Number(value) * 100) / 100) + "%";
}

export function plural(count, one, many) {
  return count === 1 ? one : many || one + "s";
}

const SAME_IN_PLURAL = new Set(["kg", "g", "ml", "dozen", "sq ft", "cu ft", "ft", "mm", "cm"]);

/** unitText(1, "bag") -> "bag", unitText(3, "bag") -> "bags", unitText(3, "kg") -> "kg" */
export function unitText(count, unit) {
  if (count === 1 || !unit || SAME_IN_PLURAL.has(unit)) return unit;
  return /(x|ch|sh|s)$/.test(unit) ? unit + "es" : unit + "s";
}

/** "3 bags", "1 kg" */
export function quantityText(count, unit) {
  return number(count) + " " + unitText(count, unit);
}

const dateTimeFormat = new Intl.DateTimeFormat("en-IN", {
  day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true,
});
const dateFormat = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" });
const dayFormat = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" });

export function dateTime(iso) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : dateTimeFormat.format(date);
}

export function dateOnly(iso) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : dateFormat.format(date);
}

/** "2026-12-01" -> "1 Dec" */
export function dayLabel(isoDay) {
  const date = new Date(isoDay + "T12:00:00");
  return Number.isNaN(date.getTime()) ? isoDay : dayFormat.format(date);
}

export function timeAgo(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const minutes = Math.round((Date.now() - date.getTime()) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return minutes + " min ago";
  const hours = Math.round(minutes / 60);
  if (hours < 24) return hours + " h ago";
  const days = Math.round(hours / 24);
  if (days < 7) return days + (days === 1 ? " day ago" : " days ago");
  return dateOnly(iso);
}

export const STATUS_LABEL = {
  placed: "Placed",
  confirmed: "Confirmed",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  cancelled: "Cancelled",
};

export const STATUS_ACTION = {
  confirmed: "Confirm order",
  out_for_delivery: "Send out for delivery",
  delivered: "Mark delivered",
  cancelled: "Cancel order",
};

export const statusLabel = (status) => STATUS_LABEL[status] || status;
