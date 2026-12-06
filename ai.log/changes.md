# Niyanta change log

## 2026-12-05 — Demo delivery login and private owner navigation

**Changed by:** Codex (OpenAI)

**Request:** Make the delivery role available alongside the buyer and seller demo options, keep the owner area private, and record future changes with attribution.

- `static/js/app.js` and `static/js/views/auth.js` remove the public Owner Console link and keep owner navigation visible only to authenticated owners. Owner sign-in uses the ordinary email and password form. The existing server-side owner role check continues to protect owner endpoints. The demo sign-in panel now offers a Delivery Staff option.
- `mm/seed.py` creates the delivery demo account in demo stores. `app.py` adds it on startup for demo stores created before this change and lists it among demo logins in the local startup banner. The seed helper skips clean stores and preserves existing accounts, including blocked accounts.
- `data/store.db` received one demo delivery account. Existing accounts and order assignments were preserved. The owner can assign an order to the demo worker from the Owner Console.
- `README.md` now documents private owner access and the delivery demo login. `AGENTS.md` tells future agents to append attributed entries to this file and omit secrets and customer data.

**Verification:** Tested clean and demo database setup, adding the account to an older demo database, duplicate prevention, and preservation of a blocked account. Verified the workspace database has both owner and delivery roles. JavaScript syntax and whitespace checks passed. Browser rendering was not tested.

## 2026-12-06 — Android menus, storefront order, and collapsible dashboards

**Changed by:** Codex (OpenAI)

**Request:** Keep the laptop and desktop presentation, reorganize the Android buyer storefront, add a reference-inspired role menu, and compact the requested seller and owner lists.

- `static/js/app.js`, `static/js/views/owner.js`, `static/js/views/seller.js`, and `static/css/components.css` add an Android-only menu with a gray surface, outline icons, and a dark selected pill. Guests, buyers, sellers, delivery workers, and owners get role-specific links. Seller and owner links use the same tab definitions as their existing navigation. Owner-only links stay private.
- `static/css/shop.css` and `static/js/views/shop.js` put Android search and the category strip above Today’s rates, keep the cart in the header, and scroll Browse all items to the actual product list.
- `static/js/lib/dom.js`, the marked seller and owner views, and `static/css/components.css` add collapsed-by-default rows with accessible expand buttons. This covers seller items and orders, and owner latest orders, orders, items and prices, category margins, seller and payout lists, and people. Existing fields and actions are shown when expanded. Matching rows retain their expanded state during in-place updates. Desktop tables keep their existing presentation.

**Verification:** All JavaScript modules passed syntax checks, all 23 pricing tests passed, and the diff passed whitespace checks. The Android layout is selected from the browser’s Android user agent. Live Android and desktop visual checks were not run in this workspace.

## 2026-12-06 — Checkout GST and compact Android row summaries

**Changed by:** Codex (OpenAI)

**Request:** Add GST at billing after seller price plus owner markup, add a GST setting for the owner, and show a small amount of information on closed Android rows.

- `mm/db.py`, `mm/settings.py`, and `mm/orders.py` add a shop-wide GST rate, defaulting to 0%, and store the rate and amount on each order. GST is rounded to the nearest paise on the merchandise subtotal after markup. Delivery is listed separately and excluded from that calculation. Earlier orders keep their totals. Order placement checks the currently calculated total against the amount displayed in checkout and asks the buyer to review changes before placing the order.
- `static/js/views/owner/settings.js` adds the rate field under Prices and stock. `static/js/lib/store.js`, `static/js/lib/parts.js`, `static/js/views/checkout.js`, and buyer and owner order views show tax in the totals and printed order slip. `mm/api_admin.py` includes GST in CSV exports. `README.md` documents the setting and calculation.
- `static/js/lib/dom.js`, `static/css/components.css`, and the marked seller and owner views provide short Android row summaries, such as price and stock, total and status, or amount due. Rows still start collapsed. Full controls and details appear when expanded. The desktop table presentation stays the same.

**Verification:** Tested the schema migration on a copy of the existing database, unchanged totals on prior orders, checkout tax calculation, rejection of a stale displayed total before stock updates, and saved GST after a rate change. All JavaScript syntax checks, 23 pricing tests, and whitespace checks passed. Live browser and Android rendering were not verified.

## 2026-12-06 — Android expandable rows default to closed

**Changed by:** Codex (OpenAI)

**Request:** Make every expandable box start closed while keeping the compact summary.

**Changes:** `static/js/lib/dom.js` now explicitly initializes each Android expandable row as closed on every render, including list refreshes. The toggle updates the row class and its accessible expanded state together. `static/css/components.css` uses the row class to hide details and keep the summary visible, removing the dependency on the browser's CSS relational selector for this behavior. Desktop tables retain their layout.

**Verification:** A JavaScript check exercised default closure, summary markup, repeat rendering, and both toggle directions. JavaScript syntax and whitespace checks passed. Live Android rendering was not verified.
