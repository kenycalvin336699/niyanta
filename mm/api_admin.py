"""
Owner endpoints. This is where the owner runs the business:

    summary / pulse      sales, margin earned, what needs attention
    orders               every order, status changes, CSV export
    products / pricing   all items, margins at three levels, categories
    sellers / payouts    what each seller has earned, and recording payments
    users                block, unblock and reset passwords
    settings             shop name, delivery fee, rounding...
"""

import csv
import io
from datetime import timedelta

from . import accounting, catalog, orders, pricing, security, settings
from .api_seller import delete_unordered_product
from .server import Response, route
from .util import (EMAIL_PATTERN, ApiError, bool_field, clean_text, format_rupees, int_field, like_pattern,
                   now, parse_int, text_field, to_iso)

ADMIN = ("admin",)


# ---------------------------------------------------------------------------
# Summary for the dashboard
# ---------------------------------------------------------------------------
def _chart(conn, tz_minutes, days=14):
    """Orders, goods sold and margin for each of the last `days` local days."""
    since = to_iso(now() - timedelta(days=days + 2))
    rows = conn.execute(
        """SELECT date(o.created_at, ?) AS day, COUNT(*) AS orders,
                  SUM(o.subtotal_paise) AS goods, SUM(m.margin) AS margin
           FROM orders o
           JOIN (SELECT order_id,
                        SUM(quantity * (buyer_price_paise - seller_price_paise)) AS margin
                 FROM order_items GROUP BY order_id) m ON m.order_id = o.id
           WHERE o.status != 'cancelled' AND o.created_at >= ?
           GROUP BY day""", ("%+d minutes" % tz_minutes, since))
    by_day = {row["day"]: row for row in rows}
    today = (now() + timedelta(minutes=tz_minutes)).date()
    chart = []
    for back in range(days - 1, -1, -1):
        day = (today - timedelta(days=back)).isoformat()
        row = by_day.get(day)
        chart.append({
            "date": day,
            "orders": row["orders"] if row else 0,
            "goods_paise": row["goods"] if row else 0,
            "margin_paise": row["margin"] if row else 0,
        })
    return chart


@route("GET", "/api/admin/summary", roles=ADMIN)
def summary(req):
    conn = req.db
    tz = max(-840, min(parse_int(req.query.get("tz"), 0), 840))

    sales = conn.execute(
        "SELECT COUNT(*) AS orders, COALESCE(SUM(subtotal_paise), 0) AS goods, "
        "COALESCE(SUM(delivery_fee_paise), 0) AS delivery FROM orders "
        "WHERE status != 'cancelled'").fetchone()
    margins = conn.execute(
        """SELECT COALESCE(SUM(oi.quantity * (oi.buyer_price_paise - oi.seller_price_paise)), 0) AS margin,
                  COALESCE(SUM(CASE WHEN o.status = 'delivered'
                       THEN oi.quantity * (oi.buyer_price_paise - oi.seller_price_paise) END), 0) AS delivered
           FROM order_items oi JOIN orders o ON o.id = oi.order_id
           WHERE o.status != 'cancelled'""").fetchone()
    by_status = {row["status"]: row["n"] for row in conn.execute(
        "SELECT status, COUNT(*) AS n FROM orders GROUP BY status")}
    people = {row["role"]: row["n"] for row in conn.execute(
        "SELECT role, COUNT(*) AS n FROM users GROUP BY role")}
    listed = conn.execute("SELECT COUNT(*) FROM products WHERE is_active = 1").fetchone()[0]
    low_stock = conn.execute(
        "SELECT COUNT(*) FROM products WHERE is_active = 1 AND stock <= ?",
        (req.cfg["low_stock_threshold"],)).fetchone()[0]

    totals = accounting.seller_totals(conn)
    owners = {row["id"] for row in conn.execute("SELECT id FROM users WHERE role = 'admin'")}
    due = [t["due_paise"] for sid, t in totals.items() if sid not in owners and t["due_paise"] > 0]

    recent = conn.execute("SELECT * FROM orders ORDER BY id DESC LIMIT 8").fetchall()
    return {
        "sales": {
            "orders": sales["orders"],
            "goods_paise": sales["goods"],
            "delivery_paise": sales["delivery"],
            "margin_paise": margins["margin"],
            "margin_delivered_paise": margins["delivered"],
        },
        "by_status": by_status,
        "people": {"buyers": people.get("buyer", 0), "sellers": people.get("seller", 0)},
        "listed": listed,
        "attention": {
            "placed": by_status.get("placed", 0),
            "low_stock": low_stock,
            "sellers_due": len(due),
            "due_paise": sum(due),
        },
        "chart": _chart(conn, tz),
        "recent_orders": [{
            "id": o["id"], "status": o["status"], "customer_name": o["customer_name"],
            "total_paise": o["total_paise"], "created_at": o["created_at"]} for o in recent],
        "global_margin_percent": pricing.bp_to_percent(req.cfg["global_margin_bp"]),
    }


@route("GET", "/api/admin/pulse", roles=ADMIN)
def pulse(req):
    """A tiny check the owner's page repeats every few seconds, to notice new orders."""
    row = req.db.execute(
        "SELECT COALESCE(MAX(id), 0) AS latest, "
        "COALESCE(SUM(CASE WHEN status = 'placed' THEN 1 END), 0) AS placed, "
        "COALESCE(SUM(CASE WHEN status IN ('placed','confirmed','out_for_delivery') THEN 1 END), 0) AS open "
        "FROM orders").fetchone()
    return {"latest_order_id": row["latest"], "placed": row["placed"], "open": row["open"]}


# ---------------------------------------------------------------------------
# Orders
# ---------------------------------------------------------------------------
def _order_filter(query):
    where, params = [], []
    status = query.get("status", "")
    if status in orders.STATUS_KEYS:
        where.append("status = ?")
        params.append(status)
    text = clean_text(query.get("q", ""))[:80]
    if text:
        pattern = like_pattern(text)
        clause = "customer_name LIKE ? ESCAPE '\\' OR phone LIKE ? ESCAPE '\\'"
        params.extend([pattern, pattern])
        digits = text.lstrip("#")
        if digits.isdigit() and len(digits) <= 12:
            clause += " OR id = ?"
            params.append(int(digits))
        where.append("(%s)" % clause)
    return (" WHERE " + " AND ".join(where)) if where else "", params


@route("GET", "/api/admin/orders", roles=ADMIN)
def order_list(req):
    limit = max(1, min(parse_int(req.query.get("limit"), 50), 200))
    offset = max(0, parse_int(req.query.get("offset"), 0))
    where, params = _order_filter(req.query)
    total = req.db.execute("SELECT COUNT(*) FROM orders" + where, params).fetchone()[0]
    rows = req.db.execute(
        "SELECT * FROM orders%s ORDER BY id DESC LIMIT ? OFFSET ?" % where,
        params + [limit, offset]).fetchall()
    counts = {row["status"]: row["n"] for row in req.db.execute(
        "SELECT status, COUNT(*) AS n FROM orders GROUP BY status")}
    return {"orders": orders.load_orders(req.db, rows, "admin"), "total": total, "counts": counts}


@route("GET", "/api/admin/orders/<int:id>", roles=ADMIN)
def order_detail(req):
    order = orders.load_order(req.db, req.params["id"], "admin")
    if order is None:
        raise ApiError(404, "We could not find that order.")
    buyer = req.db.execute("SELECT id, name, email FROM users WHERE id = ?",
                           (order["buyer_id"],)).fetchone()
    order["buyer"] = dict(buyer) if buyer else None
    order["delivery_id"] = assigned_delivery(req.db, order["id"])
    order["delivery_staff"] = [dict(row) for row in req.db.execute(
        "SELECT id, name FROM users WHERE role = 'delivery' AND is_active = 1 ORDER BY name")]
    return {"order": order}


def assigned_delivery(conn, order_id):
    row = conn.execute(
        "SELECT delivery_id FROM delivery_assignments WHERE order_id = ?", (order_id,)).fetchone()
    return row["delivery_id"] if row else None


@route("POST", "/api/admin/orders/<int:id>/delivery", roles=ADMIN)
def assign_delivery(req):
    order_id = req.params["id"]
    order = req.db.execute("SELECT status FROM orders WHERE id = ?", (order_id,)).fetchone()
    if order is None:
        raise ApiError(404, "We could not find that order.")
    if order["status"] not in ("confirmed", "out_for_delivery"):
        raise ApiError(409, "Delivery can be assigned once the order is confirmed.")
    delivery_id = int_field(req.json(), "delivery_id", "Delivery staff", 0, 2**63 - 1)
    if delivery_id == 0:
        req.db.execute("DELETE FROM delivery_assignments WHERE order_id = ?", (order_id,))
    else:
        if not req.db.execute("SELECT 1 FROM users WHERE id = ? AND role = 'delivery' AND is_active = 1",
                              (delivery_id,)).fetchone():
            raise ApiError(400, "Choose an active delivery account.")
        req.db.execute("INSERT INTO delivery_assignments (order_id, delivery_id) VALUES (?, ?) "
                       "ON CONFLICT(order_id) DO UPDATE SET delivery_id = excluded.delivery_id",
                       (order_id, delivery_id))
    return order_detail(req)


@route("POST", "/api/admin/orders/<int:id>/status", roles=ADMIN)
def order_status(req):
    data = req.json()
    status = text_field(data, "status", "Status", 1, 30)
    note = text_field(data, "note", "Note", 0, 200)
    orders.change_status(req.db, req.params["id"], status, note)
    return order_detail(req)


def _csv_text(value):
    """Stop spreadsheets from running text as a formula (=, +, -, @ at the start)."""
    text = "" if value is None else str(value)
    if text[:1] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + text
    return text


def _rupees(paise):
    return "%d.%02d" % divmod(paise, 100)


@route("GET", "/api/admin/orders.csv", roles=ADMIN)
def order_csv(req):
    where, params = _order_filter(req.query)
    rows = req.db.execute(
        "SELECT * FROM orders%s ORDER BY id DESC LIMIT 20000" % where, params).fetchall()
    loaded = orders.load_orders(req.db, rows, "admin")

    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\r\n")
    writer.writerow(["Order", "Placed (UTC)", "Status", "Customer", "Phone", "Address",
                     "Items", "Goods (INR)", "Delivery (INR)", "Total (INR)",
                     "Margin (INR)", "Payment", "Note", "GST rate (%)", "GST (INR)"])
    for o in loaded:
        writer.writerow([
            o["id"], o["created_at"], orders.status_label(o["status"]),
            _csv_text(o["customer_name"]), _csv_text(o["phone"]),
            _csv_text(o["address"].replace("\n", ", ")),
            sum(i["quantity"] for i in o["items"]),
            _rupees(o["subtotal_paise"]), _rupees(o["delivery_fee_paise"]),
            _rupees(o["total_paise"]), _rupees(o["margin_paise"]),
            _csv_text(o["payment_method"]), _csv_text(o["note"].replace("\n", " ")),
            _rupees(o["gst_rate_bp"]), _rupees(o["gst_paise"])])
    # The BOM makes Excel read the file as UTF-8.
    body = "﻿" + out.getvalue()
    filename = "orders-%s.csv" % now().strftime("%Y-%m-%d")
    return Response(body, content_type="text/csv; charset=utf-8", headers=[
        ("Content-Disposition", 'attachment; filename="%s"' % filename)])


# ---------------------------------------------------------------------------
# Products and prices
# ---------------------------------------------------------------------------
def _admin_product(req, product_id):
    product = catalog.get_product(req.db, req.cfg, product_id)
    if product is None:
        raise ApiError(404, "We could not find that item.")
    return product


def _read_margin(data):
    try:
        return pricing.percent_to_bp(data.get("margin_percent"), allow_blank=True)
    except ValueError as problem:
        raise ApiError(400, "Margin: %s" % problem)


def _listing_seller(conn, seller_id):
    row = conn.execute("SELECT id, role, is_active FROM users WHERE id = ?",
                       (seller_id,)).fetchone()
    if row is None or row["role"] not in ("seller", "admin"):
        raise ApiError(400, "Please choose a seller.")
    if not row["is_active"]:
        raise ApiError(400, "That seller is blocked.")


@route("GET", "/api/admin/products", roles=ADMIN)
def product_list(req):
    products = catalog.list_products(req.db, req.cfg)
    sellers = [{"id": u["id"], "name": u["shop_name"] or u["name"], "is_owner": u["role"] == "admin"}
               for u in req.db.execute(
                   "SELECT id, name, shop_name, role FROM users "
                   "WHERE role IN ('seller', 'admin') AND is_active = 1 ORDER BY role DESC, id")]
    return {"products": [catalog.admin_json(p) for p in products], "sellers": sellers}


@route("POST", "/api/admin/products", roles=ADMIN)
def product_create(req):
    data = req.json()
    seller_id = int_field(data, "seller_id", "Seller", 1)
    _listing_seller(req.db, seller_id)
    form = catalog.read_product_form(req.db, req.cfg, data, "seller_price_paise")
    product_id = catalog.insert_product(req.db, seller_id, form, _read_margin(data))
    return 201, {"product": catalog.admin_json(_admin_product(req, product_id))}


@route("PUT", "/api/admin/products/<int:id>", roles=ADMIN)
def product_update(req):
    product = _admin_product(req, req.params["id"])
    data = req.json()
    form = catalog.read_product_form(req.db, req.cfg, data, "seller_price_paise")
    catalog.update_product(req.db, product["id"], form)
    if "margin_percent" in data:
        req.db.execute("UPDATE products SET margin_override_bp = ? WHERE id = ?",
                       (_read_margin(data), product["id"]))
    if product["image_url"] != form["image_url"]:
        from . import uploads
        uploads.delete_if_unused(req.db, product["image_url"])
    return {"product": catalog.admin_json(_admin_product(req, product["id"]))}


@route("PATCH", "/api/admin/products/<int:id>", roles=ADMIN)
def product_patch(req):
    """Quick changes from the pricing table: margin, hide/show, stock."""
    product = _admin_product(req, req.params["id"])
    data = req.json()
    sets, params = [], []
    if "margin_percent" in data:
        sets.append("margin_override_bp = ?")
        params.append(_read_margin(data))
    if "is_active" in data:
        sets.append("is_active = ?")
        params.append(1 if bool_field(data, "is_active") else 0)
    if "stock" in data:
        sets.append("stock = ?")
        params.append(int_field(data, "stock", "Stock", 0, 1_000_000))
    if not sets:
        raise ApiError(400, "Nothing to change.")
    sets.append("updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now')")
    req.db.execute("UPDATE products SET %s WHERE id = ?" % ", ".join(sets),
                   params + [product["id"]])
    return {"product": catalog.admin_json(_admin_product(req, product["id"]))}


@route("DELETE", "/api/admin/products/<int:id>", roles=ADMIN)
def product_delete(req):
    delete_unordered_product(req.db, _admin_product(req, req.params["id"]))
    return {"ok": True}


# ---------------------------------------------------------------------------
# Margins and categories
# ---------------------------------------------------------------------------
def _pricing_payload(req):
    counts = {row["category_id"]: row["n"] for row in req.db.execute(
        "SELECT category_id, COUNT(*) AS n FROM products GROUP BY category_id")}
    return {
        "global_margin_percent": pricing.bp_to_percent(req.cfg["global_margin_bp"]),
        "round_up": req.cfg["round_up"],
        "categories": [{
            "id": c["id"], "name": c["name"], "emoji": c["emoji"], "hue": c["hue"],
            "margin_percent": pricing.bp_to_percent(c["margin_bp"]),
            "products": counts.get(c["id"], 0),
        } for c in catalog.list_categories(req.db)],
    }


@route("GET", "/api/admin/pricing", roles=ADMIN)
def pricing_get(req):
    return _pricing_payload(req)


@route("PUT", "/api/admin/pricing", roles=ADMIN)
def pricing_save(req):
    data = req.json()
    settings.save_global_margin(req.db, data.get("global_margin_percent"))
    margins = data.get("categories", {})
    if not isinstance(margins, dict):
        raise ApiError(400, "The category margins could not be read.")
    known = {c["id"]: c["name"] for c in catalog.list_categories(req.db)}
    for key, value in margins.items():
        category_id = parse_int(key)
        if category_id not in known:
            raise ApiError(400, "Unknown category.")
        try:
            bp = pricing.percent_to_bp(value, allow_blank=True)
        except ValueError as problem:
            raise ApiError(400, "%s: %s" % (known[category_id], problem))
        req.db.execute("UPDATE categories SET margin_bp = ? WHERE id = ?", (bp, category_id))
    req.reload_cfg()
    return _pricing_payload(req)


@route("POST", "/api/admin/categories", roles=ADMIN)
def category_create(req):
    data = req.json()
    name = text_field(data, "name", "Category name", 1, 40)
    emoji = text_field(data, "emoji", "Icon", 0, 8) or "\U0001F4E6"
    if req.db.execute("SELECT 1 FROM categories WHERE name = ?", (name,)).fetchone():
        raise ApiError(409, "There is already a category with that name.")
    count = req.db.execute("SELECT COUNT(*) FROM categories").fetchone()[0]
    req.db.execute("INSERT INTO categories (name, emoji, hue) VALUES (?, ?, ?)",
                   (name, emoji, count % 12))
    return 201, _pricing_payload(req)


@route("PATCH", "/api/admin/categories/<int:id>", roles=ADMIN)
def category_update(req):
    row = req.db.execute("SELECT * FROM categories WHERE id = ?", (req.params["id"],)).fetchone()
    if row is None:
        raise ApiError(404, "We could not find that category.")
    data = req.json()
    name = text_field(data, "name", "Category name", 1, 40, default=row["name"])
    emoji = text_field(data, "emoji", "Icon", 0, 8, default=row["emoji"]) or row["emoji"]
    clash = req.db.execute("SELECT 1 FROM categories WHERE name = ? AND id != ?",
                           (name, row["id"])).fetchone()
    if clash:
        raise ApiError(409, "There is already a category with that name.")
    req.db.execute("UPDATE categories SET name = ?, emoji = ? WHERE id = ?",
                   (name, emoji, row["id"]))
    return _pricing_payload(req)


@route("DELETE", "/api/admin/categories/<int:id>", roles=ADMIN)
def category_delete(req):
    used = req.db.execute("SELECT COUNT(*) FROM products WHERE category_id = ?",
                          (req.params["id"],)).fetchone()[0]
    if used:
        raise ApiError(409, "This category still has %d item%s. Move or delete them first." % (
            used, "" if used == 1 else "s"))
    result = req.db.execute("DELETE FROM categories WHERE id = ?", (req.params["id"],))
    if result.rowcount != 1:
        raise ApiError(404, "We could not find that category.")
    return _pricing_payload(req)


# ---------------------------------------------------------------------------
# People
# ---------------------------------------------------------------------------
def _person(row):
    return {
        "id": row["id"], "name": row["name"], "email": row["email"], "role": row["role"],
        "phone": row["phone"], "shop_name": row["shop_name"], "is_active": bool(row["is_active"]),
        "created_at": row["created_at"], "order_count": row["order_count"],
        "product_count": row["product_count"],
    }


PERSON_SELECT = """
SELECT u.*, (SELECT COUNT(*) FROM orders o WHERE o.buyer_id = u.id) AS order_count,
            (SELECT COUNT(*) FROM products p WHERE p.seller_id = u.id) AS product_count
FROM users u
"""


@route("GET", "/api/admin/users", roles=ADMIN)
def user_list(req):
    where, params = [], []
    role = req.query.get("role", "")
    if role in ("buyer", "seller", "admin", "delivery"):
        where.append("u.role = ?")
        params.append(role)
    text = clean_text(req.query.get("q", ""))[:80]
    if text:
        pattern = like_pattern(text)
        where.append("(u.name LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\' "
                     "OR u.shop_name LIKE ? ESCAPE '\\' OR u.phone LIKE ? ESCAPE '\\')")
        params.extend([pattern] * 4)
    sql = PERSON_SELECT + (" WHERE " + " AND ".join(where) if where else "")
    rows = req.db.execute(sql + " ORDER BY u.id DESC LIMIT 300", params).fetchall()
    return {"users": [_person(r) for r in rows]}


@route("POST", "/api/admin/users/delivery", roles=ADMIN)
def create_delivery_user(req):
    data = req.json()
    name = text_field(data, "name", "Name", 2, 80)
    email = text_field(data, "email", "Email", 1, 254).lower()
    if not EMAIL_PATTERN.match(email):
        raise ApiError(400, "Please enter a valid email address.")
    if req.db.execute("SELECT 1 FROM users WHERE email = ?", (email,)).fetchone():
        raise ApiError(409, "An account with this email already exists.")
    password = security.new_password()
    req.db.execute(
        "INSERT INTO users (name, email, password_hash, role, must_change_password) "
        "VALUES (?, ?, ?, 'delivery', 1)", (name, email, security.hash_password(password)))
    return 201, {"temp_password": password}


def _other_user(req):
    row = req.db.execute(PERSON_SELECT + " WHERE u.id = ?", (req.params["id"],)).fetchone()
    if row is None:
        raise ApiError(404, "We could not find that person.")
    if row["role"] == "admin":
        raise ApiError(400, "The owner account cannot be changed here.")
    return row


@route("PATCH", "/api/admin/users/<int:id>", roles=ADMIN)
def user_update(req):
    user = _other_user(req)
    active = bool_field(req.json(), "is_active")
    req.db.execute("UPDATE users SET is_active = ? WHERE id = ?", (1 if active else 0, user["id"]))
    if not active:
        security.delete_user_sessions(req.db, user["id"])
    row = req.db.execute(PERSON_SELECT + " WHERE u.id = ?", (user["id"],)).fetchone()
    return {"user": _person(row)}


@route("POST", "/api/admin/users/<int:id>/reset-password", roles=ADMIN)
def user_reset_password(req):
    """Make a temporary password (nobody can get an email here). It is shown once."""
    user = _other_user(req)
    temporary = security.new_password()
    req.db.execute("UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?",
                   (security.hash_password(temporary), user["id"]))
    security.delete_user_sessions(req.db, user["id"])
    return {"temp_password": temporary}


# ---------------------------------------------------------------------------
# Sellers and payouts
# ---------------------------------------------------------------------------
@route("GET", "/api/admin/sellers", roles=ADMIN)
def seller_list(req):
    totals = accounting.seller_totals(req.db)
    last_paid = {row["seller_id"]: row["last"] for row in req.db.execute(
        "SELECT seller_id, MAX(created_at) AS last FROM payouts GROUP BY seller_id")}
    sellers = []
    for u in req.db.execute(
            "SELECT id, name, email, phone, shop_name, is_active FROM users "
            "WHERE role = 'seller' ORDER BY id"):
        t = dict(totals.get(u["id"]) or accounting.empty_totals())
        t.update({"id": u["id"], "name": u["name"], "shop_name": u["shop_name"],
                  "email": u["email"], "phone": u["phone"], "is_active": bool(u["is_active"]),
                  "last_paid_at": last_paid.get(u["id"])})
        sellers.append(t)
    sellers.sort(key=lambda s: (-s["due_paise"], s["shop_name"].lower()))
    return {"sellers": sellers}


@route("GET", "/api/admin/payouts", roles=ADMIN)
def payout_list(req):
    seller_id = parse_int(req.query.get("seller_id"))
    sql = ("SELECT p.*, u.shop_name, u.name FROM payouts p JOIN users u ON u.id = p.seller_id")
    params = []
    if seller_id is not None:
        sql += " WHERE p.seller_id = ?"
        params.append(seller_id)
    rows = req.db.execute(sql + " ORDER BY p.id DESC LIMIT 200", params).fetchall()
    return {"payouts": [{
        "id": r["id"], "seller_id": r["seller_id"], "seller": r["shop_name"] or r["name"],
        "amount_paise": r["amount_paise"], "note": r["note"], "created_at": r["created_at"],
    } for r in rows]}


@route("POST", "/api/admin/payouts", roles=ADMIN)
def payout_create(req):
    data = req.json()
    seller_id = int_field(data, "seller_id", "Seller", 1)
    seller = req.db.execute("SELECT id FROM users WHERE id = ? AND role = 'seller'",
                            (seller_id,)).fetchone()
    if seller is None:
        raise ApiError(400, "Please choose a seller.")
    amount = int_field(data, "amount_paise", "Amount", 1, pricing.MAX_PRICE_RUPEES * 100)
    note = text_field(data, "note", "Note", 0, 120)
    due = accounting.seller_totals(req.db, seller_id)["due_paise"]
    if amount > due:
        raise ApiError(400, "That is more than the %s currently due to this seller." %
                       format_rupees(due))
    req.db.execute("INSERT INTO payouts (seller_id, amount_paise, note) VALUES (?, ?, ?)",
                   (seller_id, amount, note))
    return 201, {"totals": accounting.seller_totals(req.db, seller_id)}


# ---------------------------------------------------------------------------
# Settings
# ---------------------------------------------------------------------------
@route("GET", "/api/admin/settings", roles=ADMIN)
def settings_get(req):
    return {"settings": settings.owner_view(req.cfg)}


@route("PUT", "/api/admin/settings", roles=ADMIN)
def settings_save(req):
    settings.save_from_request(req.db, req.json())
    return {"settings": settings.owner_view(req.reload_cfg())}
