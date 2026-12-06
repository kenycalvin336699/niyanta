/*
  Start-up and the parts of the page that are always there: the header with
  search and cart, the footer, the page addresses and who may open which page.
*/

import { html, $, $$, mount, onClick, onSubmit, onInput, startEvents, debounce } from "./lib/dom.js";
import { icon, brandMark } from "./lib/icons.js";
import { hooks } from "./lib/api.js";
import {
  state, loadSession, loadCatalog, signOut, subscribe, emit, setUser, canBuy, homePath, buyerApp,
} from "./lib/store.js";
import { addRoutes, setGuard, startRouter, navigate, parseHash, currentKey, safePath } from "./lib/router.js";
import { openModal, closeModal, toast, toastError, setTitle } from "./lib/ui.js";
import { startCartUi } from "./lib/cartui.js";

const android = /Android/i.test(navigator.userAgent);
if (android) document.documentElement.classList.add("android");
if (buyerApp) document.documentElement.classList.add("buyer-app");

const view = (name) => () => import("./views/" + name + ".js");

addRoutes([
  { path: "/", key: "shop", load: view("shop") },
  { path: "/item/:id", key: "shop", load: view("shop") },
  { path: "/login", key: "auth", load: view("auth") },
  { path: "/signup", key: "auth", load: view("auth") },
  { path: "/checkout", key: "checkout", roles: ["buyer"], load: view("checkout") },
  { path: "/orders", key: "orders", roles: ["buyer"], load: view("orders") },
  { path: "/orders/:id", key: "order", roles: ["buyer"], load: view("order") },
  { path: "/account", key: "account", roles: "login", load: view("account") },
  { path: "/delivery", key: "delivery", roles: ["delivery"], load: view("delivery") },
  { path: "/seller", key: "seller", roles: ["seller"], load: view("seller") },
  { path: "/seller/:tab", key: "seller", roles: ["seller"], load: view("seller") },
  { path: "/seller/:tab/:id", key: "seller", roles: ["seller"], load: view("seller") },
  { path: "/owner", key: "owner", roles: ["admin"], load: view("owner") },
  { path: "/owner/:tab", key: "owner", roles: ["admin"], load: view("owner") },
  { path: "/owner/:tab/:id", key: "owner", roles: ["admin"], load: view("owner") },
]);

// ---------------------------------------------------------------------------
// Who may open which page
// ---------------------------------------------------------------------------
setGuard((route, location_) => {
  const user = state.user;
  // The owner's first password must be changed before anything else.
  if (user && user.must_change_password && (!route || route.key !== "account")) return "/account";
  if (!route) return null;
  if (buyerApp && Array.isArray(route.roles) && !route.roles.includes("buyer")) return "/";
  if (user?.role === "delivery" && route.key === "shop") return "/delivery";
  if (route.key === "auth" && user) {
    if (location_.path === "/login" && location_.query.get("switch") === "1") return null;
    return safePath(location_.query.get("next"), homePath(user));
  }
  if (route.roles) {
    const wrongRole = user && route.roles !== "login" && !route.roles.includes(user.role);
    if (!user || wrongRole) {
      const search = location_.query.toString();
      return "/login?next=" + encodeURIComponent(location_.path + (search ? "?" + search : "")) +
        (wrongRole ? "&switch=1" : "");
    }
  }
  return null;
});

hooks.session = loadSession;

hooks.signedOut = () => {
  if (!state.user) return;
  setUser(null);
  const here = parseHash();
  const search = here.query.toString();
  toast("You were signed out. Please sign in again.", { kind: "bad" });
  navigate("/login?next=" + encodeURIComponent(here.path + (search ? "?" + search : "")), { replace: true });
};

hooks.passwordChange = () => {
  if (!state.user) return;
  state.user.must_change_password = true;
  emit("session");
  navigate("/account", { replace: true });
};

// ---------------------------------------------------------------------------
// Header
// ---------------------------------------------------------------------------
function firstName(user) {
  return String(user.name || user.email).split(" ")[0];
}

function accountMenu(user) {
  return html`
    <details class="menu">
      <summary class="header-link" aria-label="Account menu">
        ${icon("user")}<span class="hide-sm">${firstName(user)}</span>${icon("chevron-down")}
      </summary>
      <div class="menu-list">
        <div class="menu-who"><strong>${user.name}</strong><span>${user.email}</span></div>
        ${user.role === "buyer" ? html`<a href="#/orders">${icon("receipt")} My orders</a>` : ""}
        ${user.role === "seller" ? html`<a href="#/seller">${icon("store")} My dashboard</a>` : ""}
        ${user.role === "admin" ? html`<a href="#/owner">${icon("sliders")} Owner console</a>` : ""}
        ${user.role === "delivery" ? html`<a href="#/delivery">${icon("truck")} My deliveries</a>` : ""}
        <a href="#/account">${icon("user")} Account</a>
        <button type="button" data-click="sign-out">${icon("logout")} Sign out</button>
      </div>
    </details>`;
}

function headerEnd() {
  const user = state.user;
  if (user && user.must_change_password) {
    return html`<button class="header-link" type="button" data-click="sign-out" aria-label="Sign out">${icon("logout")}<span class="header-auth-label">Sign out</span></button>`;
  }
  const cart = canBuy()
    ? html`<button class="btn btn-primary cart-btn" type="button" data-click="open-cart" aria-label="Open your cart">
        ${icon("cart")}<span class="hide-sm">Cart</span><span class="cart-count" data-cart-count hidden>0</span>
      </button>`
    : "";
  if (!user) {
    return html`<a class="header-link" href="#/login" aria-label="Sign in">${icon("user")}<span class="header-auth-label">Sign in</span></a>${cart}`;
  }
  if (user.role === "delivery") {
    return html`<a class="header-link" href="#/delivery" aria-label="My deliveries">${icon("truck")}<span class="hide-sm">My deliveries</span></a>${accountMenu(user)}`;
  }
  if (user.role === "seller") {
    return html`<a class="header-link" href="#/seller" aria-label="My dashboard">${icon("store")}<span class="hide-sm">My dashboard</span></a>${accountMenu(user)}`;
  }
  if (user.role === "admin") {
    return html`<a class="header-link" href="#/owner" aria-label="Owner console">${icon("sliders")}<span class="hide-sm">Owner console</span></a>${accountMenu(user)}`;
  }
  return html`${accountMenu(user)}${cart}`;
}

function renderHeader() {
  const config = state.config;
  const existing = $("#q");
  const value = existing ? existing.value : parseHash().query.get("q") || "";
  const locked = state.user && state.user.must_change_password;
  mount($("#header"), html`
    <div class="wrap header-bar">
      <a class="brand" href="#${state.user?.role === "delivery" ? "/delivery" : "/"}" aria-label="${config.site_name}: home">${brandMark()}<span class="brand-name">${config.site_name}</span></a>
      ${locked || state.user?.role === "delivery"
        ? ""
        : html`
        <form class="search" role="search" data-submit="search">
          ${icon("search", "search-icon")}
          <label class="vh" for="q">Search the shop</label>
          <input class="input" id="q" name="q" type="search" value="${value}" placeholder="${config.search_placeholder}"
            data-input="search" autocomplete="off" enterkeyhint="search" maxlength="80">
          <span class="search-key" aria-hidden="true">/</span>
          <button class="search-clear" type="button" data-click="clear-search" aria-label="Clear search" ${value ? "" : "hidden"}>${icon("x")}</button>
        </form>`}
      <nav class="header-end" aria-label="Your account">
        <div class="header-actions">${headerEnd()}</div>
        ${android && !locked ? html`
          <button class="header-link" type="button" data-click="android-menu" aria-haspopup="dialog">${icon("menu")} Menu</button>
        ` : ""}
      </nav>
    </div>`);
}

function renderFooter() {
  const config = state.config;
  const user = state.user;
  let links;
  if (!user) {
    links = html`<a href="#/">Shop</a><a href="#/login">Sign in</a>`;
  } else if (user.role === "buyer") {
    links = html`<a href="#/">Shop</a><a href="#/orders">My orders</a><a href="#/account">Account</a>`;
  } else if (user.role === "delivery") {
    links = html`<a href="#/delivery">My deliveries</a><a href="#/account">Account</a>`;
  } else if (user.role === "seller") {
    links = html`<a href="#/">Shop</a><a href="#/seller">My dashboard</a><a href="#/account">Account</a>`;
  } else {
    links = html`<a href="#/">Shop</a><a href="#/owner">Owner console</a><a href="#/account">Account</a>`;
  }
  mount($("#footer"), html`
    <div class="wrap footer-bar">
      <div class="footer-brand">${brandMark()}<strong>${config.site_name}</strong></div>
      <nav class="footer-links" aria-label="Footer">${user?.must_change_password ? "" : html`
        ${links}
        ${buyerApp || user?.role === "seller" ? "" : html`<a href="#/seller">Seller dashboard</a>`}
        ${buyerApp || user?.role === "delivery" ? "" : html`<a href="#/delivery">Delivery staff</a>`}
      `}</nav>
      <small>${config.tagline}</small>
    </div>`);
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------
function goSearch(text, fromTyping) {
  const q = text.trim();
  const target = q ? "/?q=" + encodeURIComponent(q) : "/";
  navigate(target, { replace: fromTyping && currentKey() === "shop" });
}

const typeSearch = debounce((input) => goSearch(input.value, true), 240);

onSubmit("search", (form) => {
  typeSearch.cancel();
  goSearch($("#q", form).value, false);
  $("#q", form).blur();
});

onInput("search", (input) => {
  const clear = $(".search-clear");
  if (clear) clear.hidden = !input.value;
  typeSearch(input);
});

onClick("clear-search", () => {
  const input = $("#q");
  input.value = "";
  $(".search-clear").hidden = true;
  typeSearch.cancel();
  goSearch("", true);
  input.focus();
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
  const tag = (event.target && event.target.tagName) || "";
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(tag) || (event.target && event.target.isContentEditable)) return;
  const input = $("#q");
  if (input) {
    event.preventDefault();
    input.focus();
    input.select();
  }
});

// ---------------------------------------------------------------------------
// Other buttons that work on every page
// ---------------------------------------------------------------------------
onClick("android-menu", async () => {
  const user = state.user;
  const entries = [];
  const role = user?.role;
  const base = role === "admin" ? "owner" : role === "seller" ? "seller" : "";
  if (role !== "delivery") entries.push({ path: "/", label: "Shop", icon: "store" });
  if (base) {
    const { tabs } = await view(base)();
    if (state.user !== user) return;
    entries.push(...tabs.map((tab) => ({ ...tab, path: "/" + base + "/" + tab.key })));
  } else if (role === "delivery") {
    entries.push({ path: "/delivery", label: "My deliveries", icon: "truck" });
  } else if (role === "buyer") {
    entries.push({ path: "/orders", label: "My orders", icon: "receipt" });
  } else {
    entries.push({ path: "/login", label: "Sign in", icon: "user" },
      { path: "/signup", label: "Create account", icon: "plus" });
    if (!buyerApp) entries.push({ path: "/seller", label: "Seller dashboard", icon: "box" },
      { path: "/delivery", label: "Delivery staff", icon: "truck" });
  }
  if (user) entries.push({ path: "/account", label: "Account", icon: "user" });
  const current = parseHash().path;
  const dialog = openModal({
    title: "Menu",
    body: html`<nav class="android-menu-links" aria-label="Workspace">
      ${entries.map((entry) => {
        const selected = current === entry.path ||
          (entry.path !== "/" && current.startsWith(entry.path + "/")) ||
          (base && current === "/" + base && entry.path === current + "/overview");
        return html`<a href="#${entry.path}" aria-current="${selected ? "page" : "false"}" data-click="android-menu-link">
          ${icon(entry.icon)}<span>${entry.label}</span>
        </a>`;
      })}
      ${user ? html`<button type="button" data-click="sign-out">${icon("logout")} Sign out</button>` : ""}
    </nav>`,
  });
  dialog.classList.add("android-menu");
});

onClick("android-menu-link", (link) => {
  closeModal();
  navigate(link.hash.slice(1));
});

onClick("close-modal", () => closeModal());

// "Skip to content" must not change the page address, so it only moves the focus.
onClick("skip-main", () => {
  const main = $("#main");
  main.focus();
  main.scrollIntoView();
});

onClick("sign-out", async () => {
  try {
    await signOut();
  } catch (problem) {
    toastError(problem);
    return;
  }
  if ($("#modal.android-menu[open]")) closeModal();
  toast("You are signed out.");
  navigate("/", { replace: true });
});

// The account menu closes when you pick something or click elsewhere.
document.addEventListener("click", (event) => {
  for (const menu of $$("details.menu[open]")) {
    if (!menu.contains(event.target) || event.target.closest(".menu-list a, .menu-list button")) menu.open = false;
  }
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  for (const menu of $$("details.menu[open]")) {
    menu.open = false;
    const summary = $("summary", menu);
    if (summary) summary.focus();
  }
});

// ---------------------------------------------------------------------------
// Starting
// ---------------------------------------------------------------------------
function showStartFailure(problem) {
  mount($("#main"), html`
    <div class="wrap page"><div class="empty">
      <div class="empty-icon">${icon("alert")}</div>
      <h3>We could not reach the shop</h3>
      <p>${problem && problem.message ? problem.message : "Please check your connection and try again."}</p>
      <button class="btn btn-primary" type="button" data-click="start-again">Try again</button>
    </div></div>`);
}
onClick("start-again", () => boot());

let started = false;

async function boot() {
  startEvents();
  try {
    await loadSession();
  } catch (problem) {
    showStartFailure(problem);
    return;
  }
  if (started) {
    navigate(parseHash().path, { replace: true });
    return;
  }
  started = true;

  setTitle("");
  renderHeader();
  renderFooter();
  startCartUi();

  subscribe((topic, detail) => {
    if (topic === "session") {
      renderHeader();
      renderFooter();
    } else if (topic === "route") {
      const input = $("#q");
      if (input && document.activeElement !== input) {
        input.value = detail.key === "shop" ? detail.query.get("q") || "" : "";
        const clear = $(".search-clear");
        if (clear) clear.hidden = !input.value;
      }
    } else if (topic === "cart-notes") {
      for (const note of detail.slice(0, 3)) toast(note, { kind: "bad" });
    }
  });

  startRouter($("#main"));
  loadCatalog().catch(() => {});
}

// A promise that nobody handled (for example a failed request) becomes a message.
window.addEventListener("unhandledrejection", (event) => {
  event.preventDefault();
  console.error(event.reason);
  toastError(event.reason);
});

boot();
