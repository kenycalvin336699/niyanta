/*
  People: every buyer and seller. The owner can block someone (they are signed
  out at once and their items leave the shop) or make a temporary password for
  a person who forgot theirs. Nobody can get an email here, so the password is
  shown once and handed over in person.
*/

import { html, $, mount, remount, onClick, onInput, onSubmit, formValues, debounce } from "../../lib/dom.js";
import { icon } from "../../lib/icons.js";
import { get, patch, post, query } from "../../lib/api.js";
import { number, plural, dateOnly } from "../../lib/format.js";
import { emptyState } from "../../lib/parts.js";
import { navigate } from "../../lib/router.js";
import { pageHead, searchBox, copyText } from "../../lib/console.js";
import { busy, confirmDialog, openModal, toast, toastError } from "../../lib/ui.js";

const LIST = "/owner/people";
let live = null;

const ROLE_WORDS = { buyer: "Buyer", seller: "Seller", delivery: "Delivery staff", admin: "Owner" };

function readFilters(ctx) {
  const role = ctx.query.get("role");
  return {
    role: ["buyer", "seller", "delivery"].includes(role) ? role : "",
    q: (ctx.query.get("q") || "").trim().slice(0, 80),
  };
}

function address(filters, change = {}) {
  const f = Object.assign({}, filters, change);
  const search = new URLSearchParams();
  if (f.role) search.set("role", f.role);
  if (f.q) search.set("q", f.q);
  const text = search.toString();
  return LIST + (text ? "?" + text : "");
}

async function loadUsers(page) {
  const ticket = (page.ticket += 1);
  const data = await get("/api/admin/users" + query({ role: page.f.role, q: page.f.q }));
  if (ticket !== page.ticket || live !== page) return;
  page.users = data.users;
  paintList(page);
}

function pills(page) {
  const pill = (role, label) => html`<a class="pill" href="#${address(page.f, { role })}" aria-current="${String(page.f.role === role)}">${label}</a>`;
  return html`${pill("", "Everyone")}${pill("buyer", "Buyers")}${pill("seller", "Sellers")}${pill("delivery", "Delivery staff")}`;
}

function activity(user) {
  if (user.role === "buyer") return number(user.order_count) + " " + plural(user.order_count, "order");
  if (user.role === "seller") return number(user.product_count) + " " + plural(user.product_count, "item");
  return "–";
}

function row(user) {
  const owner = user.role === "admin";
  return html`
    <tr class="${user.is_active ? "" : "is-off"}">
      <td class="cell-first" data-label="">
        <span class="cell-name">
          <strong>${user.shop_name || user.name}</strong>
          <span>${user.shop_name ? user.name + " · " : ""}${user.email}${user.phone ? " · " + user.phone : ""}</span>
        </span>
      </td>
      <td data-label="Role"><span class="chip ${owner ? "chip-dark" : user.role === "seller" ? "chip-hivis" : ""}">${ROLE_WORDS[user.role] || user.role}</span></td>
      <td class="tight" data-label="Joined">${dateOnly(user.created_at)}</td>
      <td class="tight" data-label="Activity">${activity(user)}</td>
      <td data-label="Status" data-fold-summary="${ROLE_WORDS[user.role]} · ${user.is_active ? "Active" : "Blocked"}">${user.is_active ? html`<span class="chip chip-ok">Active</span>` : html`<span class="chip chip-bad">Blocked</span>`}</td>
      <td class="fit" data-label="">
        ${owner
          ? ""
          : html`
            <div class="row-actions">
              <button class="btn btn-sm" type="button" data-click="ope-reset" data-id="${user.id}">${icon("key")} Reset password</button>
              ${user.is_active
                ? html`<button class="btn btn-sm btn-danger" type="button" data-click="ope-block" data-id="${user.id}">${icon("ban")} Block</button>`
                : html`<button class="btn btn-sm" type="button" data-click="ope-unblock" data-id="${user.id}">${icon("check")} Unblock</button>`}
            </div>`}
      </td>
    </tr>`;
}

function paintList(page) {
  mount($("#ope-pills"), pills(page));
  const slot = $("#ope-list");
  if (!page.users.length) {
    remount(slot, emptyState({
      iconName: "users",
      title: page.f.q || page.f.role ? "Nobody matches" : "No one has signed up yet",
      text: page.f.q || page.f.role ? "Try another name, email or phone number." : "Buyers and sellers appear here after they sign up.",
      action: page.f.q || page.f.role ? html`<a class="btn" href="#${LIST}">Show everyone</a>` : "",
    }));
    return;
  }
  remount(slot, html`
    <div class="table-wrap">
      <table data-android-fold class="table table-stack">
        <thead><tr><th>Person</th><th>Role</th><th>Joined</th><th>Activity</th><th>Status</th><th class="fit"><span class="vh">Actions</span></th></tr></thead>
        <tbody>${page.users.map(row)}</tbody>
      </table>
    </div>
    <p class="list-foot muted">${number(page.users.length)} ${plural(page.users.length, "person", "people")}${page.users.length >= 300 ? ". Only the newest 300 are shown; use search to find others" : ""}.</p>`);
}

export async function render(box, ctx) {
  const page = { box, ctx, f: readFilters(ctx), users: [], ticket: 0 };
  live = page;
  mount(box, html`
    ${pageHead({ title: "People", sub: "Manage buyer, seller, and delivery accounts." })}
    <div class="con-toolbar">
      <button class="btn btn-primary" type="button" data-click="ope-add-delivery">${icon("plus")} Add delivery staff</button>
      ${searchBox({ id: "ope-q", value: page.f.q, placeholder: "Search name, email, shop or phone", input: "ope-search" })}
    </div>
    <div class="pills" id="ope-pills"></div>
    <div id="ope-list"></div>`);
  await loadUsers(page);
  return {
    async update(next) {
      page.ctx = next;
      const before = page.f;
      page.f = readFilters(next);
      if (before.role !== page.f.role || before.q !== page.f.q) {
        const search = $("#ope-q");
        if (search && document.activeElement !== search) search.value = page.f.q;
        try {
          await loadUsers(page);
        } catch (problem) {
          toastError(problem);
        }
      }
    },
    cleanup() {
      page.ticket += 1;
      if (live === page) live = null;
    },
  };
}

const typeSearch = debounce((input) => {
  if (live) navigate(address(live.f, { q: input.value.trim() }), { replace: true });
}, 280);

onInput("ope-search", (input) => typeSearch(input));

const findUser = (page, element) => page.users.find((entry) => entry.id === Number(element.dataset.id));

function replaceUser(page, fresh) {
  const at = page.users.findIndex((entry) => entry.id === fresh.id);
  if (at !== -1) page.users[at] = fresh;
  paintList(page);
}

onClick("ope-block", async (button) => {
  const page = live;
  if (!page) return;
  const user = findUser(page, button);
  if (!user) return;
  const sure = await confirmDialog({
    title: "Block " + (user.shop_name || user.name) + "?",
    message: user.role === "seller"
      ? "They are signed out at once, cannot sign in, and their items disappear from the shop. You can unblock them later."
      : "They are signed out at once and cannot sign in. You can unblock them later.",
    confirmLabel: "Block",
    danger: true,
  });
  if (!sure || live !== page) return;
  try {
    const result = await busy(button, () => patch("/api/admin/users/" + user.id, { is_active: false }));
    if (!result || live !== page) return;
    replaceUser(page, result.user);
    toast((user.shop_name || user.name) + " is blocked.");
  } catch (problem) {
    toastError(problem);
  }
});

onClick("ope-unblock", async (button) => {
  const page = live;
  if (!page) return;
  const user = findUser(page, button);
  if (!user) return;
  try {
    const result = await busy(button, () => patch("/api/admin/users/" + user.id, { is_active: true }));
    if (!result || live !== page) return;
    replaceUser(page, result.user);
    toast((user.shop_name || user.name) + " can sign in again.");
  } catch (problem) {
    toastError(problem);
  }
});

onClick("ope-reset", async (button) => {
  const page = live;
  if (!page) return;
  const user = findUser(page, button);
  if (!user) return;
  const name = user.shop_name || user.name;
  const sure = await confirmDialog({
    title: "Make a new password for " + name + "?",
    message: "Their old password stops working and they are signed out. You will get a temporary password to give them. They must choose their own the next time they sign in.",
    confirmLabel: "Make new password",
  });
  if (!sure || live !== page) return;
  try {
    const result = await busy(button, () => post("/api/admin/users/" + user.id + "/reset-password"));
    if (!result) return;
    openModal({
      title: "Temporary password",
      size: "narrow",
      body: html`
        <div class="stack stack-l">
          <p>Give this password to <strong>${name}</strong> in person or by phone. It is shown only now.</p>
          <div class="secret">
            <code>${result.temp_password}</code>
            <button class="btn btn-sm" type="button" data-click="ope-copy" data-text="${result.temp_password}">${icon("copy")} Copy</button>
          </div>
          <p class="hint">When they sign in with it, the shop asks them to choose a new password straight away.</p>
        </div>`,
      foot: html`<button class="btn btn-primary" type="button" data-click="close-modal">Done</button>`,
    });
  } catch (problem) {
    toastError(problem);
  }
});

onClick("ope-copy", (button) => copyText(button.dataset.text));

onClick("ope-add-delivery", () => openModal({
  title: "Add delivery staff",
  size: "narrow",
  body: html`
    <form class="stack" data-submit="ope-create-delivery">
      <label class="field"><span>Name</span><input class="input" name="name" required minlength="2" maxlength="80" autocomplete="off"></label>
      <label class="field"><span>Email</span><input class="input" name="email" type="email" required maxlength="254" autocomplete="off"></label>
      <button class="btn btn-primary" type="submit">Create account</button>
    </form>`,
}));

onSubmit("ope-create-delivery", async (form) => {
  const page = live;
  if (!page) return;
  const values = formValues(form);
  try {
    const result = await busy(form.querySelector("button"), () => post("/api/admin/users/delivery", values));
    if (!result || live !== page) return;
    openModal({
      title: "Delivery account created",
      size: "narrow",
      body: html`<div class="stack">
        <p>Give <strong>${values.name}</strong> this temporary password. They’ll choose a new one when they sign in.</p>
        <div class="secret"><code>${result.temp_password}</code>
          <button class="btn btn-sm" type="button" data-click="ope-copy" data-text="${result.temp_password}">${icon("copy")} Copy</button>
        </div>
      </div>`,
      foot: html`<button class="btn btn-primary" type="button" data-click="close-modal">Done</button>`,
    });
    await loadUsers(page);
  } catch (problem) {
    toastError(problem);
  }
});
