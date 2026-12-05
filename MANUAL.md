# Manual

How to run, use and look after the shop. You do not need to know programming for parts 1 to 8.

**Contents**

1. [Running the shop](#1-running-the-shop)
2. [The three kinds of people](#2-the-three-kinds-of-people)
3. [Owner guide](#3-owner-guide)
4. [Seller guide](#4-seller-guide)
5. [Buyer guide](#5-buyer-guide)
6. [What you can change, and where](#6-what-you-can-change-and-where)
7. [Backups and starting fresh](#7-backups-and-starting-fresh)
8. [Putting the shop on the internet](#8-putting-the-shop-on-the-internet)
9. [How the code is organised](#9-how-the-code-is-organised)
10. [Problems and answers](#10-problems-and-answers)

---

## 1. Running the shop

**First time**

1. Install **Python 3.8 or newer** from <https://www.python.org/downloads/>. On Windows, tick **"Add Python to PATH"** in the installer.
2. Start the shop:
   - **Windows:** double-click `start.bat`.
   - **Mac / Linux:** open a terminal in this folder and run `./start.sh`.
   - Any system: `python app.py` (Windows: `py app.py` if `python` is not found).
3. Answer the two questions: **1 = building materials, 2 = groceries**, then **Y** for sample data (so you can look around) or **n** for an empty shop.
4. Open <http://127.0.0.1:8000> in your browser.

**Every other time:** start it the same way. Your answers are remembered, so it does not ask again.

**To stop:** press `Ctrl + C` in the window.

**Useful options** (add them after `python app.py`):

| Option | What it does |
|--------|--------------|
| `--demo` | Add sample sellers, items and orders (only when the shop has no sellers yet) |
| `--no-demo` | Do not ask about sample data |
| `--profile grocery` | Choose the shop type without being asked (`materials` or `grocery`). Only used the very first time |
| `--port 9000` | Use another port, if 8000 is busy |
| `--host 0.0.0.0` | Let phones and computers on your Wi-Fi open the shop. The window prints the address to use, like `http://192.168.1.20:8000` |
| `--open` | Open your browser for you |

**Which shop type?** It is saved in the data folder the first time. To switch later, stop the shop, run `python manage.py reset` (this erases everything) and start again. Everything else (names, fees, margins, categories) can be changed in the website without erasing anything.

---

## 2. The three kinds of people

| Person | How they get an account | What they can do |
|--------|-------------------------|------------------|
| **Buyer** | Sign up, choose **Buy** | Browse, fill a cart, order, follow and cancel their own orders |
| **Seller** | Sign up, choose **Sell** | List items with their own price, keep stock, see their orders and earnings |
| **Owner** | Made automatically the first time the shop starts | Everything: margins, all orders, sellers, payouts, people, settings |

Nobody can become the owner through the website. The owner login is `admin@materialmart.local` with the starter password `admin12345`. **At the first login you must choose a new password.** To use a different owner email, start the shop once with `MM_ADMIN_EMAIL=you@example.com` (Windows: `set MM_ADMIN_EMAIL=you@example.com` first) on the very first run.

**Who sees which price?**

| Person | Sees |
|--------|------|
| Seller | Their own price. Never the buyer price, the margin, or who the customers are |
| Buyer | The final price only. Never the seller, the seller's price or the margin |
| Owner | Everything: seller price, margin, buyer price, profit, customers |

This is enforced by the server, not just hidden on the page.

---

## 3. Owner guide

Sign in, then open **Owner console** (top right). The menu has seven pages. A small orange number on **Orders** counts orders that are waiting for you. While you are on any owner page, a message pops up when a new order arrives.

### 3.1 Overview

- **Stat tiles:** **New orders** waiting for you, **Low or empty stock**, **Sellers to pay**, and how many items are **In the shop**. Press a tile to go to that page.
- **The board:** the money in ledger lines: **Orders taken**, **Goods sold** (what buyers paid for the items), **Delivery fees** and **Your margin** (and how much of it is already on delivered orders).
- **14-day chart:** switch between *Sales*, *Orders* and *Margin*. Point at (or tap) a day to read it, or press **Table** to read every day. Cancelled orders are left out.
- **Latest orders** with a link to each.

### 3.2 Orders

- Filter by status (the buttons show counts) or search by order number, customer name or phone. The address in the browser remembers your filter.
- Each row has one button for the next step: **Confirm order**, then **Send out for delivery**, then **Mark delivered**.
- **View** opens the full order: customer, address, the items with the **seller price** and **your margin** for each, the money summary, and the history. You can add a note when you change the status (for example, "Driver Ravi will call").
- **Cancel order** asks you to confirm and puts the items back into stock. *Delivered* and *Cancelled* are final.
- **Export CSV** downloads the orders you are looking at (it opens in Excel). Text that could run as a formula is made safe.

### 3.3 Items & prices

Every item from every seller, with what the seller gets, your margin, and what buyers pay.

- **Type a margin** in the box to try it. The buyer price and "you earn" change as you type. Press **Enter** (or leave the box) to save. Clear the box to go back to the category or shop-wide margin. **0** means "no margin on this item".
- Change **stock** or turn the **Shown** switch off to hide an item from buyers.
- **Add an item** yourself (choose "The shop itself" or a seller), **Edit**, or delete. An item that was ordered before cannot be deleted: hide it instead.
- The form has a **live calculator**: seller price + margin = buyer price.

### 3.4 Margins

- **Shop-wide margin:** used when nothing more specific exists.
- **Category margins:** leave a box empty to use the shop-wide margin. Next to each box you see what a ₹1,000 item would sell for.
- **Add, rename or delete categories** (pick an emoji for the tile). A category that still has items cannot be deleted.
- Press **Save margins**. New prices apply to the shop at once. Orders already placed keep the prices they were made with.

Which margin wins: **item, then category, then shop-wide.**

| Seller price | Margin used | Buyer pays |
|--------------|-------------|------------|
| ₹380 | 10% (shop-wide) | ₹418 |
| ₹380 | 8% (set on the category) | ₹411 (₹410.40, rounded up) |
| ₹380 | 5% (set on the item) | ₹399 |

### 3.5 Sellers & payouts

- Per seller: **Due now** (delivered orders, at the seller's price, minus what you already paid), **Paid so far**, and what is **waiting for delivery**.
- **Record payment** after you pay a seller (bank, UPI or cash). Enter the amount and a note such as the UPI reference. You cannot record more than is due.
- **History** shows every payment to that seller. **Recent payments** are listed below.

The site does not move money. It is your record of who you owe and what you paid.

### 3.6 People

- Filter by role and search by name, email or phone.
- **Block** stops a person from signing in (they are signed out at once). **Unblock** lets them back.
- **Reset password** makes a one-time password (shown once, with a Copy button). Tell the person; they must choose a new password when they sign in.

### 3.7 Settings

Shop name, the title of the dark board on the home page, the tagline, the delivery promise, the **delivery fee**, **free delivery above** (0 means there is no free-delivery offer; a fee of 0 means delivery is always free), when stock counts as **low**, and whether buyer prices are **rounded up to the next rupee**.

---

## 4. Seller guide

1. Open **Sell on …** (bottom of the page) or sign up and choose **Sell**. Give your name, shop name, email, phone and a password (at least 8 characters).
2. After you sign in, **My dashboard** opens. The menu has four pages.

**Overview.** Open orders, items sold, what you are owed, and a list of items that are running low. Type the new stock next to a low item and press **Save**.

**My items.** Add an item with **Add an item**: name, category, size or type, **your price** (what you want to receive per unit), the unit (bag, kg, piece…), stock and an optional photo. You enter only your own price. The owner adds a margin before buyers see it, and you never see the final price.
- Change **stock** straight in the table. The **Shown** switch hides an item from buyers without deleting it.
- **Photo:** PNG, JPG, GIF or WebP, up to 4 MB. If you have no photo, the category picture is shown.
- An item that has been ordered cannot be deleted. Hide it instead.

**Orders.** The orders that include your items, with **your** price and quantity. For privacy you see no customer name, phone or address: the shop owner handles delivery. Filter by *Open*, *Delivered* or *Cancelled*.

**Earnings.** What delivered orders earned at your price, what the owner has paid, and what is still due. Payments are listed with their dates.

---

## 5. Buyer guide

1. **Browse.** Use the category tiles and the search box. Items that are sold out are greyed out.
2. **Add to cart.** Press **Add**, then use **−** and **+** (or type a number) to set the quantity. The cart opens from the top right and shows the subtotal, the delivery fee and the total. Your cart is remembered in this browser.
3. **Checkout.** You must sign in (or create a free account). Check your name, phone and delivery address (at least 10 characters), add an optional note, and choose how you will pay: **Cash on delivery** or **UPI on delivery**. The price is checked again by the server when you order.
4. **Follow your order** in **My orders**: *Placed → Confirmed → Out for delivery → Delivered*.
5. While an order is still **Placed**, you can **cancel** it. You can also **order the same items again** or **print a slip**.

---

## 6. What you can change, and where

| What | Where |
|------|-------|
| Shop name, tagline, delivery promise, delivery fee, free-delivery amount, low-stock level, rounding | Owner console → **Settings** |
| Margins and categories | Owner console → **Margins** |
| Passwords | **Account** (yours) or Owner console → **People → Reset password** (someone else's) |
| Port, listen address, data folder, owner email | Environment variables or `config.py` (see below) |
| Colours, fonts, layout | `static/css/` (`base.css` has the colour and type choices at the top) |

**Environment variables** (set them before `python app.py`; on Windows Command Prompt use `set NAME=value`):

| Name | Meaning | Default |
|------|---------|---------|
| `MM_PORT` | Port number | 8000 |
| `MM_HOST` | `127.0.0.1` = this computer only, `0.0.0.0` = your network | 127.0.0.1 |
| `MM_DATA_DIR` | Folder for the data and photos | `data` next to `app.py` |
| `MM_PROFILE` | `materials` or `grocery` (first run only) | materials |
| `MM_ADMIN_EMAIL`, `MM_ADMIN_NAME`, `MM_ADMIN_PASSWORD` | The owner account (first run only) | see above |
| `MM_SECURE_COOKIES` | Set to `1` when the shop is served over https | off |
| `MM_TRUST_PROXY` | Set to `1` only behind a reverse proxy (Caddy, nginx) | off |

---

## 7. Backups and starting fresh

Everything lives in the **`data/`** folder: `store.db` (the database) and `uploads/` (photos).

- **Back up:** `python manage.py backup` makes a zip in the `backups/` folder. It is safe to run while the shop is running. Copy the zip somewhere else (another disk, a cloud drive).
- **Restore:** stop the shop, then put `store.db` and the `uploads` folder from the zip into `data/`.
- **See what is there:** `python manage.py info`.
- **Forgot the owner password:** run `python manage.py reset-owner-password` (the shop can keep running).
- **Start completely fresh:** stop the shop, run `python manage.py reset`, type `ERASE`. This deletes every account, item, order and photo. Take a backup first if you might need anything.

**Before real customers:** if you used the sample data, run `python manage.py reset` once. The sample accounts are public.

---

## 8. Putting the shop on the internet

The built-in server is made for one small shop. Hundreds of orders a day are fine. To open it to the internet safely:

1. **Use https.** Put a reverse proxy in front, for example [Caddy](https://caddyserver.com), which gets certificates for you. A complete Caddy setup is two lines:

   ```
   shop.example.com {
       reverse_proxy 127.0.0.1:8000
   }
   ```

2. Start the shop with `MM_SECURE_COOKIES=1` and `MM_TRUST_PROXY=1` so login cookies are marked secure and the real visitor address is used for the login-attempt limits.
3. Keep `MM_HOST` as `127.0.0.1` so only the proxy can reach the shop.
4. Choose a strong owner password, remove the sample data, and **back up regularly** (a scheduled task or cron job that runs `python manage.py backup`).
5. Keep Python up to date.

Also check the legal side of selling: business registration, tax (GST) and invoices. They are outside this software.

---

## 9. How the code is organised

Every file does one job and starts with a short explanation in plain English.

```
app.py              starts the website
manage.py           backup, info, reset commands
config.py           server settings
mm/
  server.py         the web server: routes, cookies, security headers, files
  security.py       password hashing, sessions, login throttling, form-forgery tokens
  db.py             the tables, and the connection for each request
  pricing.py        the margin and price maths (start here to see how prices work)
  catalog.py        items with the right price for each kind of person
  orders.py         placing orders, the allowed status changes, stock
  accounting.py     seller earnings and payouts
  settings.py       the shop settings kept in the database
  profiles.py       the two shop types: names, categories, units, starting margins
  uploads.py        checks and stores photos
  api_public.py     sign up, sign in, account, the shop catalogue
  api_buyer.py      cart checking, orders, cancelling
  api_seller.py     items, orders and earnings for sellers
  api_admin.py      everything for the owner
  seed.py           the sample data
static/
  index.html        the one page of the website
  css/              base, components, shop, console (owner and seller), print
  js/app.js         starts the site and chooses the page from the address
  js/lib/           small helpers: pricing, money text, icons, chart, forms
  js/views/         one file per page; owner/ and seller/ hold their tabs
  fonts/            Anton and Fira Sans (open licences are included)
tests/              automated tests
```

The website talks to the server through a JSON API under `/api`. There is no build step: the browser loads the JavaScript files as they are. The server needs only Python's standard library.

**Prices are never trusted from the browser.** The cart sends item numbers and quantities only. The server looks up the prices again and works out the total.

**Run the tests:** `python run_tests.py` (under a minute). One test compares the browser's price maths with the server's on thousands of random values; it runs when Node.js is installed and is skipped otherwise.

---

## 10. Problems and answers

| Problem | What to do |
|---------|------------|
| `python` is not found | On Windows try `py`. If that fails, install Python again and tick **Add Python to PATH**. On Mac/Linux try `python3` |
| "Could not start on port 8000" | Another program uses it. Start with `--port 9000` |
| The phone cannot open the shop | Start with `--host 0.0.0.0`, use the address printed in the window, make sure the phone is on the same Wi-Fi, and allow Python through the computer's firewall |
| I forgot the owner password | `python manage.py reset-owner-password` |
| A seller forgot their password | Owner console → People → **Reset password** |
| A person cannot sign in after several tries | Too many wrong passwords are slowed down for a few minutes. Wait and try again |
| The page looks old after an update | Reload with `Ctrl + F5` |
| A photo is refused | Use a PNG, JPG, GIF or WebP file under 4 MB |
| "This item has been ordered before" when deleting | Hide the item with the **Shown** switch instead. Past orders keep their records |
| A seller says an order is missing | A seller sees only the orders that contain their own items, and never the customer's details |
| I want to change the shop type | Back up if needed, stop the shop, `python manage.py reset`, start again and choose the other type |
