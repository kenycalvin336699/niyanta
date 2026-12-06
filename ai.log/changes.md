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

## 2026-12-06 — Niyanta Buyer Android project and new logo

**Changed by:** Codex (OpenAI)

**Request:** Start the Buyer Android app in its own folder, connect it to the Niyanta website, reject other roles even with valid credentials, and apply the supplied building logo.

- `buyer/` contains the Android Studio project, Java WebView activity, manifests, launcher drawable, Gradle configuration, and emulator, physical device, and release setup instructions. Debug defaults to the host's port 8000 through the emulator. Release expects a configured HTTPS shop origin.
- `mm/server.py` and `mm/api_public.py` recognize the Buyer app's request marker. The server rejects non-buyer sign-in and signup in that context and ignores existing sessions for other roles. Existing role checks still enforce API permissions. The regular website continues accepting its four roles.
- `static/js/app.js`, `static/js/lib/store.js`, and the auth and shop views hide seller and delivery entry points in the Buyer app. `static/favicon.svg`, `static/js/lib/icons.js`, and the Android drawable use a vector redraw of the supplied black building mark. The project README links to the Buyer setup guide.

**Verification:** Exercised real server dispatch against a temporary database. Buyer sign-in passed, valid seller, delivery, and owner accounts were denied in the app, existing sessions for other roles were ignored, seller signup was blocked in the app, and normal website sign-in passed for all roles. JavaScript syntax, XML parsing, 23 pricing tests, and whitespace checks passed.

**Limitations:** Seller and Delivery Android projects are pending. No Android SDK platform or Gradle distribution was available in the workspace, and the download host could not be resolved. APK compilation and emulator testing were not performed.

## 2026-12-06 — Buyer debug address for a physical phone

**Changed by:** Codex (OpenAI)

**Request:** Diagnose the Buyer app's white screen on a physical phone and use the PC's supplied LAN address.

**Changes:** Added `buyer/gradle.properties` with the supplied host and port for the debug build. Release configuration is unaffected.

**Verification:** Confirmed that the previously generated debug BuildConfig pointed to the emulator-only host and that the project reads the new property for debug builds. Attempted an offline rebuild. The sandbox blocked access to Gradle's lock file and blocked Gradle network initialization with a temporary cache. A new APK and phone connectivity were not verified.

## 2026-12-06 — Buyer app top spacing

**Changed by:** Codex (OpenAI)

**Request:** Use the extra space at the top of the Buyer app on a physical Android phone.

**Changes:** Updated `buyer/app/src/main/java/com/niyanta/buyer/MainActivity.java` to draw the native background behind the transparent status bar on Android 11 and newer. The native frame applies system-bar, display cutout, and keyboard insets once and consumes them before they reach the WebView. Older Android versions use the system-managed layout. The page stays below the clock and status icons.

**Verification:** Compiled the Java activity against the installed Android 35 SDK with Java 17 compatibility. The whitespace check passed. The final layout was not verified on a physical phone.

## 2026-12-06 — Roll back Buyer app startup layout change

**Changed by:** Codex (OpenAI)

**Request:** Restore Buyer app startup after it began closing immediately, and record the fix.

**Changes:** Restored the prior startup and window inset handling in `buyer/app/src/main/java/com/niyanta/buyer/MainActivity.java`. Removed the new edge-to-edge window and status bar configuration introduced by the preceding spacing change. The previous top spacing can return. The configured shop address and buyer sign-in rules are unaffected.

**Verification:** Recompiled the activity with Java 17 compatibility against Android SDK 35 and ran the whitespace check. ADB could not start its listener inside the sandbox, so the phone's crash trace was unavailable. The rollback is verified in source and compilation. The underlying crash cause and on-device startup remain unverified.

## 2026-12-06 — Buyer app header spacing via website styles

**Changed by:** Codex (OpenAI)

**Request:** Reduce the extra top space in the Buyer app using the website UI, now that native startup works again.

**Changes:** `static/js/app.js` adds a styling class only in the Buyer WebView, using the existing app marker. `static/css/shop.css` removes the redundant web status-bar inset in that app and tightens the compact header and category spacing while retaining a 44px search field. Native startup and browser layouts are unaffected.

**Verification:** JavaScript syntax and whitespace checks passed. Physical phone rendering was not verified. This change addresses space inside the WebView. Any remaining space outside it would need a device check before changing native window behavior again.

## 2026-12-06 — Buyer app launcher label

**Changed by:** Codex (OpenAI)

**Request:** Show the Buyer Android app as Niyanta on the phone.

**Changes:** Set the Android application label in `buyer/app/src/main/AndroidManifest.xml` to Niyanta. The application ID and buyer-only sign-in behavior stay the same.

**Verification:** Parsed the manifest and checked the application label. Whitespace checks passed. The installed launcher label was not verified on a device.
