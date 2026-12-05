"""Active orders assigned to the signed-in delivery worker."""

from . import orders
from .server import route
from .util import ApiError

DELIVERY = ("delivery",)


@route("GET", "/api/delivery/orders", roles=DELIVERY)
def delivery_orders(req):
    rows = req.db.execute(
        """SELECT o.id, o.customer_name, o.phone, o.address, o.note,
                  o.status, o.payment_method, o.total_paise
           FROM delivery_assignments a JOIN orders o ON o.id = a.order_id
           WHERE a.delivery_id = ? AND o.status IN ('confirmed', 'out_for_delivery')
           ORDER BY o.id""", (req.user["id"],))
    return {"orders": [dict(row) for row in rows]}


@route("POST", "/api/delivery/orders/<int:id>/advance", roles=DELIVERY)
def advance_delivery(req):
    order_id = req.params["id"]
    row = req.db.execute(
        """SELECT o.status FROM delivery_assignments a JOIN orders o ON o.id = a.order_id
           WHERE a.delivery_id = ? AND o.id = ?
           AND o.status IN ('confirmed', 'out_for_delivery', 'delivered')""",
        (req.user["id"], order_id)).fetchone()
    if row is None:
        raise ApiError(404, "We could not find that delivery.")
    requested = req.json().get("status")
    if requested not in ("out_for_delivery", "delivered"):
        raise ApiError(400, "Choose a delivery status.")
    if requested != row["status"]:
        orders.change_status(req.db, order_id, requested)
    return {"status": requested}
