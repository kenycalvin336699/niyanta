/*
  Sign in and create an account. One page file serves both addresses.
*/

import { html, $, mount, onClick, onSubmit, onChange, formValues } from "../lib/dom.js";
import { icon } from "../lib/icons.js";
import { state, signIn, signUp, signOut, homePath, buyerApp } from "../lib/store.js";
import { navigate, safePath, parseHash } from "../lib/router.js";
import { busy, formError, setTitle, toast, toastError } from "../lib/ui.js";

const DEMO_PASSWORD = "demo12345";

function afterLogin(user) {
  const next = safePath(parseHash().query.get("next"), "");
  navigate(next || homePath(user), { replace: true });
}

function passwordField(id, label, autocomplete, hint = "") {
  return html`
    <div class="field">
      <label for="${id}">${label}</label>
      <div class="input-group input-group-end">
        <input class="input" id="${id}" name="${id}" type="password" autocomplete="${autocomplete}" required>
        <button class="pw-toggle" type="button" data-click="toggle-password" data-target="${id}" aria-label="Show password">${icon("eye")}</button>
      </div>
      ${hint ? html`<span class="hint">${hint}</span>` : ""}
    </div>`;
}

function demoBox() {
  if (!state.config.demo) return "";
  return html`
    <div class="panel demo-box">
      <p class="label">Trying it out?</p>
      <p class="muted">These sample accounts all use the password <strong>${DEMO_PASSWORD}</strong>.</p>
      <div class="cluster">
        <button class="btn btn-sm" type="button" data-click="demo-fill" data-email="buyer@demo.local">${icon("cart")} Buyer</button>
        ${buyerApp ? "" : html`<button class="btn btn-sm" type="button" data-click="demo-fill" data-email="seller1@demo.local">${icon("store")} Seller</button>`}
        ${buyerApp ? "" : html`<button class="btn btn-sm" type="button" data-click="demo-fill" data-email="delivery@demo.local">${icon("truck")} Delivery staff</button>`}
      </div>
    </div>`;
}

function loginPage(next) {
  const fromCheckout = next.startsWith("/checkout");
  const area = next.split("/")[1];
  const workspaces = {
    seller: ["Seller sign in", "Manage your listings, orders and earnings."],
    delivery: ["Delivery staff sign in", "Sign in with the account your shop owner created for you."],
  };
  const workspace = Object.hasOwn(workspaces, area) ? workspaces[area] : null;
  return html`
    <div class="wrap">
      <div class="auth">
        <div class="panel auth-card">
          <div class="auth-head">
            <h1>${workspace?.[0] || (fromCheckout ? "Sign in to order" : "Welcome back")}</h1>
            <p>${workspace?.[1] || (fromCheckout ? "Your cart is saved. Sign in to place your order." : "Sign in to see your orders and check out faster.")}</p>
          </div>
          ${state.user ? html`
            <div class="auth-body">
              <p>You’re signed in as <strong>${state.user.email}</strong>. Switch accounts to open this area.</p>
              <button class="btn btn-primary" type="button" data-click="switch-account">Switch account</button>
              <a class="btn" href="#${homePath(state.user)}">Back to my area</a>
            </div>` : html`
          <form class="auth-body" data-submit="login" novalidate>
            <div class="field">
              <label for="email">Email</label>
              <input class="input" id="email" name="email" type="email" inputmode="email" autocomplete="username" required autofocus>
            </div>
            ${passwordField("password", "Password", "current-password")}
            <button class="btn btn-primary btn-lg btn-block" type="submit">Sign in</button>
            ${area === "delivery" || area === "owner" ? "" : html`<p class="auth-alt">New here?
              <a class="linkish" href="#/signup${area === "seller" ? "?role=seller" : next ? "?next=" + encodeURIComponent(next) : ""}">Create an account</a>
            </p>`}
          </form>`}
        </div>
        ${state.user || area === "owner" ? "" : demoBox()}
      </div>
    </div>`;
}

function signupPage(role, next) {
  const selling = !buyerApp && role === "seller";
  return html`
    <div class="wrap">
      <div class="auth">
        <div class="panel auth-card">
          <div class="auth-head">
            <h1>Create your account</h1>
            <p>${buyerApp ? "Create a buyer account to place and track orders." : "You can buy or sell with " + state.config.site_name + "."}</p>
          </div>
          <form class="auth-body" data-submit="signup" novalidate>
            ${buyerApp ? html`<input type="hidden" name="role" value="buyer">` : html`<div class="seg seg-block" role="radiogroup" aria-label="I want to">
              <label><input type="radio" name="role" value="buyer" data-change="signup-role" ${selling ? "" : "checked"}><span>${icon("cart")} I want to buy</span></label>
              <label><input type="radio" name="role" value="seller" data-change="signup-role" ${selling ? "checked" : ""}><span>${icon("store")} I want to sell</span></label>
            </div>`}
            <div class="field">
              <label for="name">Your name</label>
              <input class="input" id="name" name="name" autocomplete="name" required maxlength="80">
            </div>
            <div class="field" id="shop-field" ${selling ? "" : "hidden"}>
              <label for="shop_name">Shop or business name</label>
              <input class="input" id="shop_name" name="shop_name" autocomplete="organization" maxlength="80">
              <span class="hint">Buyers never see this. Only you and the shop owner do.</span>
            </div>
            <div class="cols-2">
              <div class="field">
                <label for="email">Email</label>
                <input class="input" id="email" name="email" type="email" inputmode="email" autocomplete="email" required>
              </div>
              <div class="field">
                <label for="phone">Phone number</label>
                <input class="input" id="phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" required placeholder="98765 43210">
              </div>
            </div>
            ${passwordField("password", "Password", "new-password", "At least 8 characters.")}
            <button class="btn btn-primary btn-lg btn-block" type="submit">Create account</button>
            <p class="auth-alt">Already have an account? <a class="linkish" href="#/login${next ? "?next=" + encodeURIComponent(next) : ""}">Sign in</a></p>
          </form>
        </div>
      </div>
    </div>`;
}

export function render(ctx) {
  const next = safePath(ctx.query.get("next"), "");
  if (ctx.path === "/signup") {
    setTitle("Create account");
    mount(ctx.root, signupPage(ctx.query.get("role") === "seller" ? "seller" : "buyer", next));
  } else {
    setTitle("Sign in");
    mount(ctx.root, loginPage(next));
  }
  const first = $("input:not([type=radio])", ctx.root);
  if (first && !(window.matchMedia && window.matchMedia("(pointer: coarse)").matches)) first.focus();
}

// ---------------------------------------------------------------------------
onSubmit("login", async (form) => {
  const { email, password } = formValues(form);
  formError(form, "");
  if (!email.trim() || !password) {
    formError(form, "Please enter your email and password.");
    return;
  }
  try {
    const user = await busy($('[type="submit"]', form), () => signIn(email.trim(), password));
    toast("Signed in as " + user.name);
    afterLogin(user);
  } catch (problem) {
    formError(form, problem.message);
    const field = $("#password", form);
    if (field) field.select();
  }
});

onSubmit("signup", async (form) => {
  const values = formValues(form);
  formError(form, "");
  try {
    const user = await busy($('[type="submit"]', form), () =>
      signUp({
        role: values.role,
        name: values.name,
        email: values.email,
        phone: values.phone,
        shop_name: values.role === "seller" ? values.shop_name : "",
        password: values.password,
      })
    );
    toast(user.role === "seller" ? "Account created. Add your first item to start selling." : "Account created. Welcome!");
    afterLogin(user);
  } catch (problem) {
    formError(form, problem.message);
  }
});

onChange("signup-role", (input) => {
  const form = input.closest("form");
  const selling = input.value === "seller";
  $("#shop-field", form).hidden = !selling;
  if (selling) $("#shop_name", form).focus();
});

onClick("toggle-password", (button) => {
  const field = document.getElementById(button.dataset.target);
  if (!field) return;
  const show = field.type === "password";
  field.type = show ? "text" : "password";
  button.setAttribute("aria-label", show ? "Hide password" : "Show password");
  button.innerHTML = String(icon(show ? "eye-off" : "eye"));
});

onClick("demo-fill", (button) => {
  const form = button.closest(".auth").querySelector("form");
  $("#email", form).value = button.dataset.email;
  $("#password", form).value = DEMO_PASSWORD;
  formError(form, "");
  $('[type="submit"]', form).focus();
});

onClick("switch-account", async (button) => {
  const next = safePath(parseHash().query.get("next"), "/");
  try {
    await busy(button, signOut);
    navigate("/login?next=" + encodeURIComponent(next), { replace: true });
  } catch (problem) {
    toastError(problem);
  }
});
