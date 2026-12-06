"""
Orders: placing them, moving them through their statuses, and turning them
into JSON.

Statuses only move one way:

    Placed -> Confirmed -> Out for delivery -> Delivered
    (any of these, before Delivered, can become Cancelled)

Cancelling puts the items back into stock. Delivered and Cancelled are final.
"""

from . import catalog, pricing
from .util import ApiError, check_phone, int_field, text_field

STATUSES = [
    ("placed", "Placed"),
    ("confirmed", "Confirmed"),
    ("out_for_delivery", "Out for delivery"),
    ("delivered", "Delivered"),
    ("cancelled", "Cancelled"),
]
STATUS_KEYS = [key for key, _label in STATUSES]
OPEN_STATUSES = ("placed", "confirmed", "out_for_delivery")

NEXT_STATUSES = {
    "placed": ["confirmed", "cancelled"],
    "confirmed": ["out_for_delivery", "cancelled"],
    "out_for_delivery": ["delivered", "cancelled"],
    "delivered": [],
    "cancelled": [],
}

MAX_LINES = 60
MAX_LINE_QTY = 10000


def status_label(status):
    return dict(STATUSES).get(status, status)


# ---------------------------------------------------------------------------
# Placing an order
# ---------------------------------------------------------------------------
def read_cart(data):
    """Check the cart sent by the browser. Returns {product_id: quantity}.

    Duplicate lines are merged so the stock check cannot be sidestepped.
    """
    items = data.get("items")
    if not isinstance(items, list) or not items:
        raise ApiError(400, "Your cart is empty.")
    if len(items) > MAX_LINES:
        raise ApiError(400, "Please order at most %d different items at a time." % MAX_LINES)
    wanted = {}
    for item in items:
        if not isinstance(item, dict):
            raise ApiError(400, "The cart could not be read.")
        product_id = int_field(item, "id", "Item", 1)
        quantity = int_field(item, "qty", "Quantity", 1, MAX_LINE_QTY)
        wanted[product_id] = wanted.get(product_id, 0) + quantity
        if wanted[product_id] > MAX_LINE_QTY:
            raise ApiError(400, "Quantity is too large for one item.")
    return wanted


def create_order(conn, cfg, user, data):
    """Create an order for `user` from the browser's cart. Returns the order id.

    Must run inside a transaction (the server does that for every change).
    Prices and stock are read again here, so nothing the browser says about
    money is ever trusted.
    """
    wanted = read_cart(data)
    details = {
        "customer_name": text_field(data, "customer_name", "Name", 2, 80),
        "phone": check_phone(text_field(data, "phone", "Phone number", 1, 18)),
        "address": text_field(data, "address", "Delivery address", 10, 400, multiline=True),
        "note": text_field(data, "note", "Delivery note", 0, 200, multiline=True),
    }
    payment = text_field(data, "payment_method", "Payment method", 0, 40,
                         default=cfg["payment_methods"][0]) or cfg["payment_methods"][0]
    if payment not in cfg["payment_methods"]:
        raise ApiError(400, "Please choose how you will pay.")

    lines, problems = [], []
    for product_id, quantity in wanted.items():
        product = catalog.get_product(conn, cfg, product_id)
        if product is None or not product["available"]:
            problems.append({"id": product_id, "available_qty": 0,
                             "message": "%s is no longer available." % (
                                 product["name"] if product else "An item")})
        elif product["stock"] < quantity:
            problems.append({"id": product_id, "available_qty": product["stock"],
                             "message": "Only %d %s of %s left." % (
                                 product["stock"], product["unit"], product["name"])
                             if product["stock"] > 0 else "%s is out of stock." % product["name"]})
        else:
            lines.append((product, quantity))
    if problems:
        raise ApiError(409, problems[0]["message"], code="cart_changed", problems=problems)

    subtotal = sum(p["buyer_price_paise"] * q for p, q in lines)
    fee = pricing.delivery_fee_paise(
        subtotal, cfg["delivery_fee_paise"], cfg["free_delivery_above_paise"])

    gst_rate = cfg.get("gst_rate_bp", 0)
    gst = (subtotal * gst_rate + 5000) // 10000
    total = subtotal + fee + gst
    if "expected_total_paise" in data:
        expected = int_field(data, "expected_total_paise", "Expected total", 0)
        if expected != total:
            raise ApiError(409, "Your order total changed. Review it and place the order again.",
                           code="total_changed")

    cursor = conn.execute(
        "INSERT INTO orders (buyer_id, customer_name, phone, address, note, payment_method, "
        "subtotal_paise, delivery_fee_paise, total_paise, gst_rate_bp, gst_paise) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (user["id"], details["customer_name"], details["phone"], details["address"],
         details["note"], payment, subtotal, fee, total, gst_rate, gst))
    order_id = cursor.lastrowid

    for product, quantity in lines:
        conn.execute(
            "INSERT INTO order_items (order_id, product_id, seller_id, product_name, unit, "
            "quantity, buyer_price_paise, seller_price_paise) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (order_id, product["id"], product["seller_id"], product["name"], product["unit"],
             quantity, product["buyer_price_paise"], product["seller_price_paise"]))
        taken = conn.execute(
            "UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?",
            (quantity, product["id"], quantity))
        if taken.rowcount != 1:
            raise RuntimeError("Stock changed while placing the order")

    conn.execute("INSERT INTO order_events (order_id, status) VALUES (?, 'placed')", (order_id,))
    # Remember the delivery details for next time.
    conn.execute("UPDATE users SET phone = ?, address = ? WHERE id = ?",
                 (details["phone"], details["address"], user["id"]))
    return order_id


# ---------------------------------------------------------------------------
# Changing the status
# ---------------------------------------------------------------------------
def change_status(conn, order_id, new_status, note=""):
    """Move an order to `new_status`. Raises ApiError if the move is not allowed."""
    order = conn.execute("SELECT status FROM orders WHERE id = ?", (order_id,)).fetchone()
    if order is None:
        raise ApiError(404, "We could not find that order.")
    if new_status not in NEXT_STATUSES.get(order["status"], []):
        raise ApiError(409, "An order that is %s cannot be changed to %s." % (
            status_label(order["status"]).lower(), status_label(new_status).lower()),
            code="bad_status")

    if new_status == "cancelled":
        for item in conn.execute(
                "SELECT product_id, quantity FROM order_items WHERE order_id = ?", (order_id,)):
            conn.execute("UPDATE products SET stock = stock + ? WHERE id = ?",
                         (item["quantity"], item["product_id"]))

    conn.execute("UPDATE orders SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') "
                 "WHERE id = ?", (new_status, order_id))
    conn.execute("INSERT INTO order_events (order_id, status, note) VALUES (?, ?, ?)",
                 (order_id, new_status, note))


# ---------------------------------------------------------------------------
# Reading orders
# ---------------------------------------------------------------------------
def _items_by_order(conn, order_ids):
    result = {oid: [] for oid in order_ids}
    if not order_ids:
        return result
    marks = ",".join("?" * len(order_ids))
    for row in conn.execute(
            "SELECT oi.*, u.shop_name AS seller_shop, u.name AS seller_name "
            "FROM order_items oi JOIN users u ON u.id = oi.seller_id "
            "WHERE oi.order_id IN (%s) ORDER BY oi.id" % marks, order_ids):
        result[row["order_id"]].append(row)
    return result


def _events_by_order(conn, order_ids):
    result = {oid: [] for oid in order_ids}
    if not order_ids:
        return result
    marks = ",".join("?" * len(order_ids))
    for row in conn.execute(
            "SELECT order_id, status, note, created_at FROM order_events "
            "WHERE order_id IN (%s) ORDER BY id" % marks, order_ids):
        result[row["order_id"]].append(
            {"status": row["status"], "note": row["note"], "at": row["created_at"]})
    return result


def order_json(order, items, events, view):
    """One order as JSON. view is "buyer" or "admin".

    The buyer view has no seller price, no profit and no seller names. The
    admin view adds all of them.
    """
    lines = []
    margin = 0
    for item in items:
        line = {
            "product_id": item["product_id"],
            "name": item["product_name"],
            "unit": item["unit"],
            "quantity": item["quantity"],
            "price_paise": item["buyer_price_paise"],
            "line_total_paise": item["buyer_price_paise"] * item["quantity"],
        }
        if view == "admin":
            profit = (item["buyer_price_paise"] - item["seller_price_paise"]) * item["quantity"]
            margin += profit
            line["seller_price_paise"] = item["seller_price_paise"]
            line["seller_shop"] = item["seller_shop"] or item["seller_name"]
            line["profit_paise"] = profit
        lines.append(line)

    data = {
        "id": order["id"],
        "status": order["status"],
        "created_at": order["created_at"],
        "updated_at": order["updated_at"],
        "customer_name": order["customer_name"],
        "phone": order["phone"],
        "address": order["address"],
        "note": order["note"],
        "payment_method": order["payment_method"],
        "subtotal_paise": order["subtotal_paise"],
        "delivery_fee_paise": order["delivery_fee_paise"],
        "total_paise": order["total_paise"],
        "gst_rate_bp": order["gst_rate_bp"],
        "gst_paise": order["gst_paise"],
        "items": lines,
        "events": events,
    }
    if view == "admin":
        data["margin_paise"] = margin
        data["buyer_id"] = order["buyer_id"]
        data["next_statuses"] = NEXT_STATUSES.get(order["status"], [])
    else:
        data["can_cancel"] = order["status"] == "placed"
    return data


def load_orders(conn, order_rows, view):
    ids = [row["id"] for row in order_rows]
    items = _items_by_order(conn, ids)
    events = _events_by_order(conn, ids)
    return [order_json(row, items[row["id"]], events[row["id"]], view) for row in order_rows]


def load_order(conn, order_id, view):
    row = conn.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
    if row is None:
        return None
    return load_orders(conn, [row], view)[0]
