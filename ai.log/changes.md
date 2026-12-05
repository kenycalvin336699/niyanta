# Niyanta change log

## 2026-12-05 — Demo delivery login and private owner navigation

**Changed by:** Codex (OpenAI)

**Request:** Make the delivery role available alongside the buyer and seller demo options, keep the owner area private, and record future changes with attribution.

- `static/js/app.js` and `static/js/views/auth.js` remove the public Owner Console link and keep owner navigation visible only to authenticated owners. Owner sign-in uses the ordinary email and password form. The existing server-side owner role check continues to protect owner endpoints. The demo sign-in panel now offers a Delivery Staff option.
- `mm/seed.py` creates the delivery demo account in demo stores. `app.py` adds it on startup for demo stores created before this change and lists it among demo logins in the local startup banner. The seed helper skips clean stores and preserves existing accounts, including blocked accounts.
- `data/store.db` received one demo delivery account. Existing accounts and order assignments were preserved. The owner can assign an order to the demo worker from the Owner Console.
- `README.md` now documents private owner access and the delivery demo login. `AGENTS.md` tells future agents to append attributed entries to this file and omit secrets and customer data.

**Verification:** Tested clean and demo database setup, adding the account to an older demo database, duplicate prevention, and preservation of a blocked account. Verified the workspace database has both owner and delivery roles. JavaScript syntax and whitespace checks passed. Browser rendering was not tested.
