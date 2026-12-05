/*
  Account: your details and your password. The owner's first sign-in lands here
  too, because the starter password must be changed before anything else.
*/

import { html, $, mount, onSubmit, formValues } from "../lib/dom.js";
import { icon } from "../lib/icons.js";
import { post } from "../lib/api.js";
import { state, setUser, homePath } from "../lib/store.js";
import { navigate } from "../lib/router.js";
import { busy, formError, setTitle, toast } from "../lib/ui.js";

function passwordPanel(forced) {
  return html`
    <section class="panel stack">
      <h2 class="panel-title">${forced ? "Choose a new password" : "Change password"}</h2>
      ${forced
        ? html`<div class="notice notice-warn">${icon("lock")}<span>You are using a starter or temporary password. Choose your own now, then you can carry on.</span></div>`
        : ""}
      <form class="stack" data-submit="change-password" novalidate>
        <div class="field">
          <label for="current">${forced ? "Starter or temporary password" : "Current password"}</label>
          <input class="input" id="current" name="current" type="password" autocomplete="current-password" required>
        </div>
        <div class="cols-2">
          <div class="field">
            <label for="new">New password</label>
            <input class="input" id="new" name="new" type="password" autocomplete="new-password" required minlength="8">
            <span class="hint">At least 8 characters.</span>
          </div>
          <div class="field">
            <label for="again">New password again</label>
            <input class="input" id="again" name="again" type="password" autocomplete="new-password" required>
          </div>
        </div>
        <div><button class="btn btn-primary" type="submit">Save new password</button></div>
      </form>
    </section>`;
}

function profilePanel(user) {
  const seller = user.role === "seller";
  const buyer = user.role === "buyer";
  return html`
    <section class="panel stack">
      <h2 class="panel-title">Your details</h2>
      <form class="stack" data-submit="save-profile" novalidate>
        <div class="field">
          <label for="email">Email</label>
          <input class="input" id="email" type="email" value="${user.email}" readonly>
          <span class="hint">This is what you sign in with. It cannot be changed here.</span>
        </div>
        <div class="cols-2">
          <div class="field">
            <label for="name">Name</label>
            <input class="input" id="name" name="name" autocomplete="name" required maxlength="80" value="${user.name}">
          </div>
          <div class="field">
            <label for="phone">Phone number</label>
            <input class="input" id="phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" required value="${user.phone}">
          </div>
        </div>
        ${seller
          ? html`<div class="field">
              <label for="shop_name">Shop or business name</label>
              <input class="input" id="shop_name" name="shop_name" required maxlength="80" value="${user.shop_name}">
              <span class="hint">Buyers never see this. Only you and the shop owner do.</span>
            </div>`
          : ""}
        ${buyer
          ? html`<div class="field">
              <label for="address">Delivery address</label>
              <textarea class="textarea" id="address" name="address" rows="3" maxlength="400" autocomplete="street-address">${user.address}</textarea>
              <span class="hint">We fill this in at checkout.</span>
            </div>`
          : ""}
        <div><button class="btn btn-primary" type="submit">Save details</button></div>
      </form>
    </section>`;
}

export function render(ctx) {
  const user = state.user;
  const forced = user.must_change_password;
  setTitle(forced ? "Choose a new password" : "Account");
  mount(ctx.root, html`
    <div class="wrap page page-narrow">
      <div class="page-head"><h1 class="page-title">${forced ? "One more step" : "Your account"}</h1></div>
      <div class="stack stack-l">
        ${forced ? passwordPanel(true) : html`${profilePanel(user)}${passwordPanel(false)}`}
      </div>
    </div>`);
  if (forced) $("#current", ctx.root).focus();
}

onSubmit("save-profile", async (form) => {
  const values = formValues(form);
  formError(form, "");
  const user = state.user;
  try {
    const result = await busy($('[type="submit"]', form), () =>
      post("/api/account/profile", {
        name: values.name,
        phone: values.phone,
        address: user.role === "buyer" ? values.address : user.address,
        shop_name: user.role === "seller" ? values.shop_name : user.shop_name,
      })
    );
    setUser(result.user);
    toast("Your details are saved.");
  } catch (problem) {
    formError(form, problem.message);
  }
});

onSubmit("change-password", async (form) => {
  const values = formValues(form);
  formError(form, "");
  if (values.new !== values.again) {
    formError(form, "The two new passwords are not the same.");
    return;
  }
  const wasForced = state.user.must_change_password;
  try {
    const result = await busy($('[type="submit"]', form), () =>
      post("/api/account/password", { current: values.current, new: values.new })
    );
    setUser(result.user);
    form.reset();
    toast("Your password is changed.");
    if (wasForced) navigate(homePath(result.user), { replace: true });
  } catch (problem) {
    formError(form, problem.message);
  }
});
