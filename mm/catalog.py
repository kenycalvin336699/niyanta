"""
Products, categories and their prices.

Every product read through this file is a plain dict holding the database
columns plus these worked-out keys:

    margin_bp / margin_source   the margin that applies and where it came from
    buyer_price_paise           what the BUYER pays per unit
    profit_paise                the owner's profit per unit
    available                   visible to buyers (listed, and its seller is not blocked)
    in_stock                    available and stock > 0

Three "shapers" turn a product into JSON for each kind of visitor. They are the
privacy wall: the buyer shape has no seller price or margin, and the seller
shape has no buyer price or margin.
"""

import re

from . import pricing
from .util import ApiError, bool_field, int_field, text_field

PRODUCT_SELECT = """
SELECT p.*,
       c.name       AS category_name,
       c.emoji      AS category_emoji,
       c.hue        AS category_hue,
       c.margin_bp  AS category_margin_bp,
       u.name       AS seller_name,
       u.shop_name  AS seller_shop,
       u.email      AS seller_email,
       u.is_active  AS seller_active,
       u.role       AS seller_role
FROM products p
JOIN categories c ON c.id = p.category_id
JOIN users u      ON u.id = p.seller_id
"""

MAX_PUBLIC_STOCK = 10000
UPLOAD_URL = re.compile(r"^/uploads/[0-9a-f]{32}\.(jpg|png|webp|gif)$")
HTTPS_URL = re.compile(r"^https://[^\s\"'<>\\]{4,480}$")


def priced(row, cfg):
    """A product row with its margin and prices worked out."""
    item = dict(row)
    bp, source = pricing.effective_margin(
        item["margin_override_bp"], item["category_margin_bp"], cfg["global_margin_bp"])
    item["margin_bp"] = bp
    item["margin_source"] = source
    item["buyer_price_paise"] = pricing.buyer_price_paise(
        item["seller_price_paise"], bp, cfg["round_up"])
    item["profit_paise"] = item["buyer_price_paise"] - item["seller_price_paise"]
    item["available"] = bool(item["is_active"] and item["seller_active"])
    item["in_stock"] = item["available"] and item["stock"] > 0
    return item


def get_product(conn, cfg, product_id):
    row = conn.execute(PRODUCT_SELECT + " WHERE p.id = ?", (product_id,)).fetchone()
    return priced(row, cfg) if row else None


def list_products(conn, cfg, seller_id=None):
    sql = PRODUCT_SELECT
    params = []
    if seller_id is not None:
        sql += " WHERE p.seller_id = ?"
        params.append(seller_id)
    sql += " ORDER BY p.name COLLATE NOCASE"
    return [priced(row, cfg) for row in conn.execute(sql, params)]


def list_categories(conn):
    return [dict(row) for row in conn.execute("SELECT * FROM categories ORDER BY id")]


# ---------------------------------------------------------------------------
# JSON shapes
# ---------------------------------------------------------------------------
def public_json(p):
    """What a BUYER may see. No seller, no seller price, no margin."""
    return {
        "id": p["id"],
        "name": p["name"],
        "spec": p["spec"],
        "description": p["description"],
        "unit": p["unit"],
        "category_id": p["category_id"],
        "price_paise": p["buyer_price_paise"],
        "stock": min(p["stock"], MAX_PUBLIC_STOCK),
        "in_stock": p["in_stock"],
        "image_url": p["image_url"],
    }


def seller_json(p):
    """What a SELLER sees about their own item. Their price only."""
    return {
        "id": p["id"],
        "name": p["name"],
        "spec": p["spec"],
        "description": p["description"],
        "unit": p["unit"],
        "category_id": p["category_id"],
        "category_name": p["category_name"],
        "category_emoji": p["category_emoji"],
        "category_hue": p["category_hue"],
        "price_paise": p["seller_price_paise"],
        "stock": p["stock"],
        "image_url": p["image_url"],
        "is_active": bool(p["is_active"]),
    }


def admin_json(p):
    """Everything, for the owner."""
    return {
        "id": p["id"],
        "name": p["name"],
        "spec": p["spec"],
        "description": p["description"],
        "unit": p["unit"],
        "category_id": p["category_id"],
        "category_name": p["category_name"],
        "category_emoji": p["category_emoji"],
        "category_hue": p["category_hue"],
        "seller_id": p["seller_id"],
        "seller_shop": p["seller_shop"] or p["seller_name"],
        "seller_is_owner": p["seller_role"] == "admin",
        "seller_active": bool(p["seller_active"]),
        "seller_price_paise": p["seller_price_paise"],
        "buyer_price_paise": p["buyer_price_paise"],
        "profit_paise": p["profit_paise"],
        "margin_percent": pricing.bp_to_percent(p["margin_bp"]),
        "margin_source": p["margin_source"],
        "margin_override_percent": pricing.bp_to_percent(p["margin_override_bp"]),
        "stock": p["stock"],
        "image_url": p["image_url"],
        "is_active": bool(p["is_active"]),
    }


# ---------------------------------------------------------------------------
# The shop front
# ---------------------------------------------------------------------------
def public_catalog(conn, cfg):
    """Everything the shop front needs in one go.

    Products are ordered with in-stock items first, then best sellers, then by
    name. `featured` lists the ids shown on the rate board: the best sellers,
    at most two per category so the board shows variety.
    """
    sold = {row["product_id"]: row["sold"] for row in conn.execute(
        "SELECT oi.product_id, SUM(oi.quantity) AS sold "
        "FROM order_items oi JOIN orders o ON o.id = oi.order_id "
        "WHERE o.status != 'cancelled' GROUP BY oi.product_id")}

    products = [priced(row, cfg) for row in conn.execute(
        PRODUCT_SELECT + " WHERE p.is_active = 1 AND u.is_active = 1")]
    products.sort(key=lambda p: (0 if p["in_stock"] else 1,
                                 -sold.get(p["id"], 0),
                                 p["name"].lower()))

    featured, per_category = [], {}
    for p in products:
        if len(featured) >= 6:
            break
        if p["in_stock"] and per_category.get(p["category_id"], 0) < 2:
            featured.append(p["id"])
            per_category[p["category_id"]] = per_category.get(p["category_id"], 0) + 1

    counts = {}
    for p in products:
        counts[p["category_id"]] = counts.get(p["category_id"], 0) + 1
    categories = [
        {"id": c["id"], "name": c["name"], "emoji": c["emoji"], "hue": c["hue"],
         "count": counts.get(c["id"], 0)}
        for c in list_categories(conn)
    ]
    return {
        "categories": categories,
        "products": [public_json(p) for p in products],
        "featured": featured,
    }


# ---------------------------------------------------------------------------
# Reading and checking product forms (used by the seller and owner pages)
# ---------------------------------------------------------------------------
def check_image_url(url):
    if not url:
        return ""
    if UPLOAD_URL.match(url) or HTTPS_URL.match(url):
        return url
    raise ApiError(400, "The photo link must start with https://")


def read_product_form(conn, cfg, data, price_key):
    """Validate a product form. Returns a dict ready to store."""
    category_id = int_field(data, "category_id", "Category", 1)
    if conn.execute("SELECT 1 FROM categories WHERE id = ?", (category_id,)).fetchone() is None:
        raise ApiError(400, "Please choose a category.")
    unit = text_field(data, "unit", "Unit", 1, 20)
    if unit not in cfg["units"]:
        raise ApiError(400, "Please choose a unit from the list.")
    return {
        "name": text_field(data, "name", "Name", 2, 100),
        "spec": text_field(data, "spec", "Size or grade", 0, 60),
        "description": text_field(data, "description", "Description", 0, 500, multiline=True),
        "category_id": category_id,
        "unit": unit,
        "seller_price_paise": int_field(
            data, price_key, "Price", 1, pricing.MAX_PRICE_RUPEES * 100),
        "stock": int_field(data, "stock", "Stock", 0, 1_000_000),
        "image_url": check_image_url(text_field(data, "image_url", "Photo link", 0, 500)),
        "is_active": bool_field(data, "is_active", True),
    }


def insert_product(conn, seller_id, form, margin_override_bp=None):
    cursor = conn.execute(
        "INSERT INTO products (seller_id, category_id, name, spec, description, unit, "
        "seller_price_paise, stock, image_url, margin_override_bp, is_active) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (seller_id, form["category_id"], form["name"], form["spec"], form["description"],
         form["unit"], form["seller_price_paise"], form["stock"], form["image_url"],
         margin_override_bp, 1 if form["is_active"] else 0))
    return cursor.lastrowid


def update_product(conn, product_id, form):
    conn.execute(
        "UPDATE products SET category_id = ?, name = ?, spec = ?, description = ?, unit = ?, "
        "seller_price_paise = ?, stock = ?, image_url = ?, is_active = ?, "
        "updated_at = strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id = ?",
        (form["category_id"], form["name"], form["spec"], form["description"], form["unit"],
         form["seller_price_paise"], form["stock"], form["image_url"],
         1 if form["is_active"] else 0, product_id))
