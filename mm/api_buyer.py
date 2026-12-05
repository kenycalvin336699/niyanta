"""
Buyer endpoints: place an order, see your orders, cancel one that is still new.

Buyers only ever see the FINAL price. The seller's price, the margin and the
profit never leave the server in these answers.
"""

from . import orders
from .server import route
from .util import ApiError, parse_int

BUYER = ("buyer",)


@route("POST", "/api/orders", roles=BUYER)
def place_order(req):
    order_id = orders.create_order(req.db, req.cfg, req.user, req.json())
    return 201, {"order": orders.load_order(req.db, order_id, "buyer")}


@route("GET", "/api/orders", roles=BUYER)
def my_orders(req):
    limit = max(1, min(parse_int(req.query.get("limit"), 50), 100))
    offset = max(0, parse_int(req.query.get("offset"), 0))
    total = req.db.execute("SELECT COUNT(*) FROM orders WHERE buyer_id = ?",
                           (req.user["id"],)).fetchone()[0]
    rows = req.db.execute(
        "SELECT * FROM orders WHERE buyer_id = ? ORDER BY id DESC LIMIT ? OFFSET ?",
        (req.user["id"], limit, offset)).fetchall()
    return {"orders": orders.load_orders(req.db, rows, "buyer"), "total": total}


def _own_order(req):
    row = req.db.execute(
        "SELECT * FROM orders WHERE id = ? AND buyer_id = ?",
        (req.params["id"], req.user["id"])).fetchone()
    if row is None:
        raise ApiError(404, "We could not find that order.")
    return row


@route("GET", "/api/orders/<int:id>", roles=BUYER)
def order_detail(req):
    order = _own_order(req)
    return {"order": orders.load_orders(req.db, [order], "buyer")[0]}


@route("POST", "/api/orders/<int:id>/cancel", roles=BUYER)
def cancel_order(req):
    order = _own_order(req)
    if order["status"] != "placed":
        raise ApiError(409, "This order has already been confirmed, so it can no longer be "
                            "cancelled here. Please contact the shop.", code="bad_status")
    orders.change_status(req.db, order["id"], "cancelled", "Cancelled by the buyer")
    return {"order": orders.load_orders(
        req.db, [req.db.execute("SELECT * FROM orders WHERE id = ?", (order["id"],)).fetchone()],
        "buyer")[0]}
