"""
Seller endpoints: the seller's own items, orders and earnings, and photo upload.

Sellers only ever see THEIR OWN price. They never see the owner's margin, the
price buyers pay, or any buyer's name, phone or address.
"""

import config
from . import accounting, catalog, security, uploads
from .server import route
from .util import ApiError, bool_field, int_field, parse_int

SELLER = ("seller",)
upload_throttle = security.Throttle(max_events=80, window_seconds=3600)


def _owned_product(req):
    product = catalog.get_product(req.db, req.cfg, req.params["id"])
    if product is None or product["seller_id"] != req.user["id"]:
        raise ApiError(404, "We could not find that item.")
    return product


def _seller_view(req, product_id):
    return catalog.seller_json(catalog.get_product(req.db, req.cfg, product_id))


# ---------------------------------------------------------------------------
# Overview
# ---------------------------------------------------------------------------
@route("GET", "/api/seller/summary", roles=SELLER)
def summary(req):
    totals = accounting.seller_totals(req.db, req.user["id"])
    threshold = req.cfg["low_stock_threshold"]
    products = catalog.list_products(req.db, req.cfg, seller_id=req.user["id"])
    live = [p for p in products if p["is_active"]]

    def short(p):
        return {"id": p["id"], "name": p["name"], "unit": p["unit"], "stock": p["stock"]}

    totals.update({
        "products": len(products),
        "live": len(live),
        "low_stock": [short(p) for p in live if 0 < p["stock"] <= threshold][:8],
        "out_of_stock": [short(p) for p in live if p["stock"] == 0][:8],
    })
    return totals


# ---------------------------------------------------------------------------
# Items
# ---------------------------------------------------------------------------
@route("GET", "/api/seller/products", roles=SELLER)
def list_products(req):
    products = catalog.list_products(req.db, req.cfg, seller_id=req.user["id"])
    return {"products": [catalog.seller_json(p) for p in products]}


@route("POST", "/api/seller/products", roles=SELLER)
def create_product(req):
    form = catalog.read_product_form(req.db, req.cfg, req.json(), "price_paise")
    product_id = catalog.insert_product(req.db, req.user["id"], form)
    return 201, {"product": _seller_view(req, product_id)}


@route("PUT", "/api/seller/products/<int:id>", roles=SELLER)
def update_product(req):
    product = _owned_product(req)
    form = catalog.read_product_form(req.db, req.cfg, req.json(), "price_paise")
    catalog.update_product(req.db, product["id"], form)
    if product["image_url"] != form["image_url"]:
        uploads.delete_if_unused(req.db, product["image_url"])
    return {"product": _seller_view(req, product["id"])}


@route("PATCH", "/api/seller/products/<int:id>", roles=SELLER)
def patch_product(req):
    """Quick changes from the table: stock and hide/show."""
    product = _owned_product(req)
    data = req.json()
    sets, params = [], []
    if "stock" in data:
        sets.append("stock = ?")
        params.append(int_field(data, "stock", "Stock", 0, 1_000_000))
    if "is_active" in data:
        sets.append("is_active = ?")
        params.append(1 if bool_field(data, "is_active") else 0)
    if not sets:
        raise ApiError(400, "Nothing to change.")
    sets.append("updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now')")
    req.db.execute("UPDATE products SET %s WHERE id = ?" % ", ".join(sets),
                   params + [product["id"]])
    return {"product": _seller_view(req, product["id"])}


@route("DELETE", "/api/seller/products/<int:id>", roles=SELLER)
def delete_product(req):
    product = _owned_product(req)
    delete_unordered_product(req.db, product)
    return {"ok": True}


def delete_unordered_product(conn, product):
    """Delete an item that was never ordered. Ordered items can only be hidden."""
    if conn.execute("SELECT 1 FROM order_items WHERE product_id = ? LIMIT 1",
                    (product["id"],)).fetchone():
        raise ApiError(409, "This item has been ordered before, so it cannot be deleted. "
                            "Hide it instead.", code="has_orders")
    conn.execute("DELETE FROM products WHERE id = ?", (product["id"],))
    uploads.delete_if_unused(conn, product["image_url"])


# ---------------------------------------------------------------------------
# Orders and earnings
# ---------------------------------------------------------------------------
@route("GET", "/api/seller/orders", roles=SELLER)
def seller_orders(req):
    limit = max(1, min(parse_int(req.query.get("limit"), 50), 200))
    offset = max(0, parse_int(req.query.get("offset"), 0))
    total = req.db.execute("SELECT COUNT(*) FROM order_items WHERE seller_id = ?",
                           (req.user["id"],)).fetchone()[0]
    rows = req.db.execute(
        """SELECT oi.id, oi.order_id, oi.product_name, oi.unit, oi.quantity,
                  oi.seller_price_paise, o.status, o.created_at
           FROM order_items oi JOIN orders o ON o.id = oi.order_id
           WHERE oi.seller_id = ? ORDER BY o.id DESC, oi.id LIMIT ? OFFSET ?""",
        (req.user["id"], limit, offset)).fetchall()
    return {
        "total": total,
        "lines": [{
            "id": r["id"],
            "order_id": r["order_id"],
            "created_at": r["created_at"],
            "status": r["status"],
            "name": r["product_name"],
            "unit": r["unit"],
            "quantity": r["quantity"],
            "price_paise": r["seller_price_paise"],
            "earn_paise": r["seller_price_paise"] * r["quantity"],
        } for r in rows],
    }


@route("GET", "/api/seller/earnings", roles=SELLER)
def earnings(req):
    data = accounting.seller_totals(req.db, req.user["id"])
    data["payouts"] = [
        {"id": r["id"], "amount_paise": r["amount_paise"], "note": r["note"],
         "created_at": r["created_at"]}
        for r in req.db.execute(
            "SELECT * FROM payouts WHERE seller_id = ? ORDER BY id DESC LIMIT 100",
            (req.user["id"],))]
    return data


# ---------------------------------------------------------------------------
# Photo upload (sellers and the owner)
# ---------------------------------------------------------------------------
@route("POST", "/api/upload", roles=("seller", "admin"))
def upload_photo(req):
    if not req.handler.headers.get("Content-Type", "").lower().startswith("image/"):
        raise ApiError(415, "Please upload a photo.")
    key = "user-%d" % req.user["id"]
    if upload_throttle.blocked(key):
        raise ApiError(429, "You have uploaded a lot of photos. Please try again later.")
    upload_throttle.record(key)
    data = req.body_bytes(config.MAX_UPLOAD_BYTES + 1)
    return 201, {"url": uploads.save_image(data)}
