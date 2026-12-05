/*
  Moving between pages.

  Addresses look like  #/orders/12?x=1  . Nothing is reloaded: the browser only
  changes the part after the #. Each page is a small file that is loaded the
  first time it is needed.

  A page file exports  render(ctx)  and may return { update(ctx), cleanup() }.
  update() is called instead of render() when the next address belongs to the
  same page (the shop, for example, when you pick another category).
*/

import { html, mount } from "./dom.js";
import { icon } from "./icons.js";
import { emit } from "./store.js";

const routes = [];
let current = null; // { route, view, ctx }
let counter = 0;
let guard = () => null;
let rootElement = null;

/** Each route: { path: "/orders/:id", key: "order", load: () => import(...), roles?: [...] } */
export function addRoutes(list) {
  for (const route of list) {
    const keys = [];
    const pattern = route.path
      .split("/")
      .map((part) => {
        if (part.startsWith(":")) {
          keys.push(part.slice(1));
          return "([^/]+)";
        }
        return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      })
      .join("/");
    routes.push(Object.assign({}, route, { regex: new RegExp("^" + pattern + "$"), keys }));
  }
}

export function setGuard(fn) {
  guard = fn;
}

export function parseHash() {
  const text = location.hash.slice(1) || "/";
  const mark = text.indexOf("?");
  let path = mark === -1 ? text : text.slice(0, mark);
  if (!path.startsWith("/")) path = "/" + path;
  if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  const query = new URLSearchParams(mark === -1 ? "" : text.slice(mark + 1));
  return { path, query };
}

function match(path) {
  for (const route of routes) {
    const found = route.regex.exec(path);
    if (!found) continue;
    const params = {};
    route.keys.forEach((key, index) => {
      try {
        params[key] = decodeURIComponent(found[index + 1]);
      } catch (problem) {
        params[key] = found[index + 1];
      }
    });
    return { route, params };
  }
  return null;
}

export function currentPath() {
  return parseHash().path;
}

export function currentKey() {
  return current ? current.route.key : "";
}

/** A safe in-app path from user-controlled text (used for ?next=). */
export function safePath(text, fallback = "/") {
  const value = String(text || "");
  return /^\/(?!\/)[^\s\\]*$/.test(value) ? value : fallback;
}

export function navigate(path, options = {}) {
  const target = "#" + path;
  if (location.hash === target) {
    go();
    return;
  }
  if (options.replace) location.replace(target);
  else location.hash = path;
}

export function reload() {
  go();
}

export function startRouter(root) {
  rootElement = root;
  window.addEventListener("hashchange", go);
  go();
}

function showNotFound() {
  mount(rootElement, html`
    <div class="wrap page"><div class="empty">
      <div class="empty-icon">${icon("search")}</div>
      <h3>We could not find that page</h3>
      <p>The address may be old or mistyped.</p>
      <a class="btn btn-primary" href="#/">Go to the shop</a>
    </div></div>`);
}

function showFailure(retry, problem) {
  console.error(problem);
  mount(rootElement, html`
    <div class="wrap page"><div class="empty">
      <div class="empty-icon">${icon("alert")}</div>
      <h3>This page did not load</h3>
      <p>${(problem && problem.message) || "Please check your connection and try again."}</p>
      <button class="btn btn-primary" type="button" data-retry>Try again</button>
    </div></div>`);
  const button = rootElement.querySelector("[data-retry]");
  if (button) button.addEventListener("click", retry);
}

async function go() {
  const ticket = ++counter;
  const location_ = parseHash();
  const found = match(location_.path);

  const redirect = guard(found ? found.route : null, location_);
  if (redirect) {
    navigate(redirect, { replace: true });
    return;
  }
  if (!found) {
    teardown();
    showNotFound();
    emit("route", { path: location_.path, key: "" });
    return;
  }

  const { route, params } = found;
  const ctx = { root: rootElement, path: location_.path, query: location_.query, params, route, key: route.key };

  if (current && current.route.key === route.key && current.view && current.view.update) {
    current.ctx = ctx;
    try {
      await current.view.update(ctx);
    } catch (problem) {
      showFailure(go, problem);
    }
    emit("route", ctx);
    return;
  }

  let module;
  try {
    module = await route.load();
  } catch (problem) {
    if (ticket === counter) {
      teardown();
      showFailure(go, problem);
    }
    return;
  }
  if (ticket !== counter) return; // a newer address took over while this page was loading

  teardown();
  mount(rootElement, "");
  let view = null;
  try {
    view = (await module.render(ctx)) || {};
  } catch (problem) {
    if (ticket === counter) showFailure(go, problem);
    return;
  }
  if (ticket !== counter) {
    if (view.cleanup) view.cleanup();
    return;
  }
  current = { route, view, ctx };
  window.scrollTo(0, 0);
  rootElement.focus({ preventScroll: true });
  emit("route", ctx);
}

function teardown() {
  if (current && current.view && current.view.cleanup) {
    try {
      current.view.cleanup();
    } catch (problem) {
      console.error(problem);
    }
  }
  current = null;
}
