/*
  What the website knows right now: who is signed in, the shop's settings, the
  item list, and the cart.

  Other files read from here and listen with subscribe(). The cart is kept in
  this browser (localStorage), so it survives a reload. The server never trusts
  it: prices and stock are checked again when an order is placed.
*/

import { get, post, setToken } from "./api.js";
import { deliveryFee } from "./pricing.js";
import { quantityText } from "./format.js";

export const buyerApp = navigator.userAgent.split(/\s+/).includes("NiyantaBuyer/1");

export const MAX_LINE_QTY = 10000;
const CART_KEY = "mm_cart_v2";

export const state = {
  ready: false,
  user: null,
  config: null,
  catalog: null,
  products: new Map(),
  categories: new Map(),
  catalogAt: 0,
};

// ---------------------------------------------------------------------------
// Listening
// ---------------------------------------------------------------------------
const listeners = new Set();

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function emit(topic, detail) {
  for (const fn of Array.from(listeners)) {
    try {
      fn(topic, detail);
    } catch (problem) {
      console.error(problem);
    }
  }
}

// ---------------------------------------------------------------------------
// Session
// ---------------------------------------------------------------------------
function takeSession(data) {
  if (data.csrf !== undefined) setToken(data.csrf);
  if ("user" in data) state.user = data.user;
  if (data.config) state.config = data.config;
}

export async function loadSession() {
  const data = await get("/api/session");
  takeSession(data);
  state.ready = true;
  emit("session");
  return data;
}

export async function signIn(email, password) {
  const data = await post("/api/auth/login", { email, password });
  takeSession(data);
  emit("session");
  return state.user;
}

export async function signUp(fields) {
  const data = await post("/api/auth/signup", fields);
  takeSession(data);
  emit("session");
  return state.user;
}

export async function signOut() {
  const data = await post("/api/auth/logout");
  takeSession(data);
  emit("session");
}

export function setUser(user) {
  state.user = user;
  emit("session");
}

export const isOwner = () => !!state.user && state.user.role === "admin";
export const isSeller = () => !!state.user && state.user.role === "seller";
export const isBuyer = () => !!state.user && state.user.role === "buyer";
/** Visitors who are not signed in can fill a cart; sellers and the owner cannot buy. */
export const canBuy = () => !state.user || state.user.role === "buyer";

export function homePath(user = state.user) {
  if (user && user.role === "admin") return "/owner";
  if (user && user.role === "seller") return "/seller";
  if (user && user.role === "delivery") return "/delivery";
  return "/";
}

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------
let catalogRequest = null;

export function loadCatalog(force = false) {
  if (!force && state.catalog && Date.now() - state.catalogAt < 20000) return Promise.resolve(state.catalog);
  if (!catalogRequest) {
    catalogRequest = get("/api/catalog")
      .then((data) => {
        state.catalog = data;
        state.products = new Map(data.products.map((product) => [product.id, product]));
        state.categories = new Map(data.categories.map((category) => [category.id, category]));
        state.catalogAt = Date.now();
        reconcileCart();
        emit("catalog");
        return data;
      })
      .finally(() => {
        catalogRequest = null;
      });
  }
  return catalogRequest;
}

export const categoryOf = (product) => state.categories.get(product.category_id);
export const hueOf = (product) => {
  const category = categoryOf(product);
  return category ? category.hue : 0;
};
export const emojiOf = (product) => {
  const category = categoryOf(product);
  return category ? category.emoji : "📦";
};

// ---------------------------------------------------------------------------
// Cart
// ---------------------------------------------------------------------------
const cart = new Map();

function readCart() {
  cart.clear();
  try {
    const saved = JSON.parse(localStorage.getItem(CART_KEY) || "[]");
    if (!Array.isArray(saved)) return;
    for (const entry of saved.slice(0, 60)) {
      if (!Array.isArray(entry)) continue;
      const id = Number(entry[0]);
      const qty = Number(entry[1]);
      if (Number.isInteger(id) && id > 0 && Number.isInteger(qty) && qty > 0) {
        cart.set(id, Math.min(qty, MAX_LINE_QTY));
      }
    }
  } catch (problem) {
    cart.clear();
  }
}

function saveCart() {
  try {
    localStorage.setItem(CART_KEY, JSON.stringify(Array.from(cart)));
  } catch (problem) {
    /* Private windows can refuse storage. The cart still works until the page closes. */
  }
}

readCart();

window.addEventListener("storage", (event) => {
  if (event.key === CART_KEY) {
    readCart();
    emit("cart", {});
  }
});

export const cartQty = (id) => cart.get(id) || 0;
export const cartLineCount = () => cart.size;

/** The most the buyer can ask for: what is in stock, and never above the limit. */
export function maxQty(id) {
  const product = state.products.get(id);
  return product ? Math.max(0, Math.min(product.stock, MAX_LINE_QTY)) : MAX_LINE_QTY;
}

/** Set a quantity. Returns { qty, limit, clamped } so the screen can say what happened. */
export function setQty(id, wanted) {
  let qty = Math.floor(Number(wanted));
  if (!Number.isFinite(qty) || qty < 1) qty = 0;
  const limit = maxQty(id);
  let clamped = false;
  if (qty > limit) {
    qty = limit;
    clamped = true;
  }
  const before = cart.get(id) || 0;
  if (qty <= 0) cart.delete(id);
  else cart.set(id, qty);
  saveCart();
  if (qty !== before) emit("cart", { id, before, after: qty });
  return { qty, limit, clamped };
}

export function addToCart(id, amount = 1) {
  return setQty(id, cartQty(id) + amount);
}

export function clearCart() {
  cart.clear();
  saveCart();
  emit("cart", {});
}

/** Lines with their items. Items that are no longer for sale are left out. */
export function cartLines() {
  const lines = [];
  for (const [id, qty] of cart) {
    const product = state.products.get(id);
    if (product) lines.push({ product, qty, total_paise: product.price_paise * qty });
  }
  return lines;
}

export function cartSummary() {
  const lines = cartLines();
  const subtotal = lines.reduce((sum, line) => sum + line.total_paise, 0);
  const config = state.config || { delivery_fee_paise: 0, free_delivery_above_paise: 0 };
  const fee = deliveryFee(subtotal, config.delivery_fee_paise, config.free_delivery_above_paise);
  let toFree = 0;
  if (subtotal > 0 && config.delivery_fee_paise > 0 && config.free_delivery_above_paise > subtotal) {
    toFree = config.free_delivery_above_paise - subtotal;
  }
  const gstRate = config.gst_rate_bp || 0;
  const gst = Math.floor(subtotal / 10000) * gstRate +
    Math.floor(((subtotal % 10000) * gstRate + 5000) / 10000);
  return { lines, subtotal, fee, gst, gstRate, total: subtotal + fee + gst, toFree };
}

/**
 * Make the cart agree with what is on sale now. Items that are gone are
 * dropped and quantities above the stock are lowered. Returns sentences for
 * the buyer, and also announces them so a toast can show them.
 */
export function reconcileCart() {
  const notes = [];
  for (const [id, qty] of Array.from(cart)) {
    const product = state.products.get(id);
    if (!product || !product.in_stock) {
      cart.delete(id);
      notes.push((product ? product.name : "An item") + " is no longer available, so it was taken out of your cart.");
    } else if (qty > Math.min(product.stock, MAX_LINE_QTY)) {
      const left = Math.min(product.stock, MAX_LINE_QTY);
      cart.set(id, left);
      notes.push("Only " + quantityText(left, product.unit) + " of " + product.name + " left. Your cart was updated.");
    }
  }
  if (notes.length) {
    saveCart();
    emit("cart", {});
    emit("cart-notes", notes);
  }
  return notes;
}

/** After the server says the cart changed (409), fix the cart to match its answer. */
export function applyProblems(problems) {
  for (const problem of problems || []) {
    if (problem.available_qty > 0) setQty(problem.id, problem.available_qty);
    else setQty(problem.id, 0);
  }
}
