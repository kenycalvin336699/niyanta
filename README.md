# Niyanta

One small online shop with **four roles**: sellers list items at their own price, you (the owner) add a margin, and buyers order at the final price. Buyers never see the seller's price or your margin. Sellers never see what buyers pay or who they are. Delivery staff see the contact, address and amount to collect for their assigned active orders.

On first launch, choose the building materials profile or the QuickMart grocery profile.

| Shop type | Name | Sells | Starting margin | Delivery |
|-----------|------|-------|-----------------|----------|
| Building materials | Niyanta | cement, bricks, steel, paint, pipes… | 10% | ₹40, free above ₹5,000 |
| Groceries | QuickMart | milk, vegetables, snacks, staples… | 20% | ₹25, free above ₹199 |

All of these (and the shop name) can be changed later inside the website. Nothing needs to be edited in code.

You need **Python 3.8 or newer** and nothing else. No `pip install`, no Node, no internet. (Tested on Python 3.11, 3.12 and 3.13.)

---

## Start it

**Windows:** double-click **`start.bat`**.
**Mac / Linux:** open a terminal in this folder and run **`./start.sh`**.
Or, on any system: `python app.py` (on Windows `py app.py` if `python` is not found).

The first time, it asks two questions:

1. *What will you sell?* 1 = building materials, 2 = groceries.
2. *Add sample sellers, items and orders so you can look around?* Say **Y** to try the shop, or **n** for an empty shop.

Then open **<http://127.0.0.1:8000>** in your browser. Press `Ctrl + C` to stop.

Phone on the same Wi-Fi? Start with `python app.py --host 0.0.0.0`. The window shows the address to type on the phone.

## Log in

| Who | Email | Password |
|-----|-------|----------|
| Owner | `admin@niyanta.local` | `admin12345` (you must choose a new one at your first login) |
| Seller (sample data only) | `seller1@demo.local` | `demo12345` |
| Buyer (sample data only) | `buyer@demo.local` | `demo12345` |
| Delivery staff (sample data only) | `delivery@demo.local` | `demo12345` |

The sample accounts are public (they are written here), so they are only for trying the shop. Before real customers use it, stop the site and run `python manage.py reset` to start clean.

---

The owner uses the regular Sign in page. The Owner Console link appears only after signing in as the owner. There is no public owner demo login.

## Android Buyer app

Open the [buyer project](buyer/README.md) in Android Studio. It connects to the same Niyanta shop and accepts buyer accounts.

## The four areas

| Area | Link | What you can do |
|------|------|-----------------|
| Buyer | `#/` | Shop, check a delivery address in Google Maps, and track orders |
| Seller | `#/seller` | Manage products and stock and view your orders and earnings |
| Delivery staff | `#/delivery` | Open Google Maps directions for assigned orders and update their delivery status |
| Owner | `#/owner` | Monitor the shop, manage people and assignments, and set shop-wide, category, or item margins |

Google Maps opens when someone chooses a Maps link. The destination comes from the checkout address, and no Google API key is required.

## Assign a delivery

1. In **Owner → People**, choose **Add delivery staff**. Give the worker the temporary password shown on screen. They use the regular sign-in page and choose a new password on their first sign-in.
2. Confirm an order, open its details under **Owner → Orders**, choose a worker in **Delivery assignment**, and save.
3. The worker opens **My deliveries**, starts the delivery, and marks it delivered at the door. Buyers see these updates in their order history.

## How the price is made

```
Buyer price = Seller price + margin %
```

The most specific margin wins: the margin on the **item**, else the margin on its **category**, else the **shop-wide** margin. A margin of 0% on an item is a real choice ("sell at the seller's price"); an empty box means "use the next level".

Buyer prices are rounded **up** to a whole rupee, so rounding never costs you money. You can turn this off in Owner → Settings. Delivery is a flat fee, free above an amount you choose.

Money is stored as whole paise and margins as whole basis points (12.5% = 1250). The browser and the server use the same rules, so the price you preview is the price buyers pay. The tests compare the two on about 20,000 sample prices and amounts.

### GST at checkout

Set the shop-wide **GST rate (%)** under **Owner → Settings → Prices and stock**. The default is 0%. Catalog prices include the owner’s markup. The cart and checkout add GST on the item subtotal, with delivery listed separately. Placed orders retain their original GST rate, GST amount, and total when the setting changes.

## Who sees what

| | Seller price | Margin & profit | Buyer price | Customer name, phone, address |
|---|:---:|:---:|:---:|:---:|
| Buyer | no | no | yes | own orders |
| Seller | own items | no | no | no |
| Owner | yes | yes | yes | yes |

This is enforced on the server, not just hidden on the page. The tests scan every answer the server gives to buyers and sellers to be sure nothing leaks.

---

## What I kept, and what I dropped

| From QuickMart (Node) I kept | From Niyanta (Python) I kept |
|---|---|
| The fast "quick commerce" shop front: category chips, live search, sold-out items greyed out | Three real roles: buyer, seller, owner, each with their own pages |
| Slide-out cart with quantity buttons, delivery fee and "free above ₹X" | Margin on item, category or whole shop |
| Cart remembered in the browser; the server re-checks every price at checkout | Money in whole paise, never floating point numbers |
| Live price calculator in the item form | Hashed passwords, form-forgery protection, login throttling, escaped output |
| Stat tiles, an item table with a show/hide switch | Order steps (placed, confirmed, out for delivery, delivered, cancelled) |
| The grocery starter catalogue | Seller earnings, owner dashboard, block users, sample data, tests, manual |

| Dropped from QuickMart | Dropped from Niyanta |
|---|---|
| One shared "seller key" (`seller123`) in place of accounts | Pages built as text in Python, a reload on every click |
| A JSON file as the database: the whole file is rewritten on every change, and a damaged file made it start again with sample data | Photos only as pasted links |
| Prices as floating-point numbers (rounding surprises) | Shop name, fees and categories fixed in `config.py` |
| Seller and owner views mixed: the key holder saw all profit | A default owner password that you had to remember to change |
| Orders with no address, no status, no history | No record of what was paid to sellers |
| Needing Node.js and `npm install` | A single shop type |

## What is new

- **One fast single-page app** with soft gray panels, compact outline icons, and responsive navigation for phones, tablets, and desktops.
- **Two shop types** from one code base, chosen at first run.
- **Seller dashboard**: stock you can edit in the table, low-stock list, orders with the seller's own earnings, an earnings ledger, **photo upload** (PNG, JPG, GIF or WebP up to 4 MB).
- **Owner dashboard**: 14-day chart (sales, orders, margin), one-click order steps, margins page with live examples, items & prices table, **seller payouts** (record what you paid, see what is still due), people page (block, reset a password), settings, CSV export of orders.
- **New-order alert** for the owner, a **printable order slip** and "order again" for buyers.
- **Safer by default**: forced password change for the starter owner password, strict content security policy, session cookies the page cannot read, photo checks by file content, CSV files that cannot run formulas.
- `manage.py` for backups, owner password reset and a clean restart.

---

## Files

```
app.py            starts the website            manage.py   backup / reset commands
config.py         server settings (port, data folder)
mm/               the server: pricing, orders, security, database, one file per job
static/           the website: index.html, css/, js/ (no build step), fonts/
tests/            about 160 automated tests
start.bat / start.sh / run_tests.py
```

Your data lives in the **`data/`** folder (created on first run): `store.db` plus `uploads/`. Back it up with `python manage.py backup`.

## Run the tests

```
python run_tests.py
```

They use temporary data and never touch your shop. They take under a minute.

## Good to know

- **Payment is on delivery** (cash or UPI at the door). There are no online payments.
- **No email or SMS.** The owner sees new orders on the dashboard and calls customers.
- **You pay sellers yourself.** The site keeps the record (what is due, what you paid), it does not move money.
- **Built for one small shop on one computer.** Python's built-in server and SQLite handle hundreds of orders a day. See MANUAL.md, "Putting the site online", before opening it to the internet.
- Check the rules for your business (for example GST and invoices). They are outside this software.

For step-by-step help for the owner, sellers and buyers, read **[MANUAL.md](MANUAL.md)**.
