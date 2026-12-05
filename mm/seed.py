"""
Sample data, so the shop looks alive the first time you open it.

    python app.py --demo

It adds sellers, buyers, items, a few margins, two weeks of orders and one
payment to a seller. Safe to run twice: it does nothing if sellers already exist.

All demo accounts use the password  demo12345. They are only for trying the
site. Before real customers arrive, start fresh with:  python manage.py reset
"""

import random
from datetime import timedelta

from . import orders, security, settings
from .util import now, to_iso

DEMO_PASSWORD = "demo12345"
DEMO_DELIVERY_EMAIL = "delivery@demo.local"

ADDRESSES = [
    "Plot 14, Sardar Estate, Ajwa Road, Vadodara 390019",
    "B-302, Shreeji Heights, Alkapuri, Vadodara 390007",
    "Site office, Nizampura Road, Vadodara 390002",
    "Survey 118, near Manjalpur Circle, Vadodara 390011",
    "12 Harni Road, behind Airport Circle, Vadodara 390022",
    "A-9, Gotri Green Park, Gotri, Vadodara 390021",
]

# (name, email, phone, shop)
MATERIAL_SELLERS = [
    ("Ramesh Patel", "seller1@demo.local", "9876500001", "Patel Building Supplies"),
    ("Sunita Shah", "seller2@demo.local", "9876500002", "Shah Hardware & Paints"),
    ("Kiran Mehta", "seller3@demo.local", "9876500004", "Mehta Traders"),
]

# (name, email, phone)
MATERIAL_BUYERS = [
    ("Demo Buyer", "buyer@demo.local", "9876500003"),
    ("Anita Constructions", "anita@demo.local", "9876500005"),
    ("Rohit Interiors", "rohit@demo.local", "9876500006"),
]

# (seller index, category, name, spec, unit, price in rupees, stock, description, margin override %)
MATERIAL_PRODUCTS = [
    (0, "Cement", "OPC 53 Grade Cement", "50 kg bag", "bag", 380, 240,
     "High-strength ordinary Portland cement for slabs, beams, columns and RCC work.", None),
    (0, "Cement", "PPC Cement", "50 kg bag", "bag", 355, 180,
     "Portland pozzolana cement. Good for plastering, brickwork and general masonry.", None),
    (2, "Cement", "White Cement", "5 kg pack", "bag", 185, 60,
     "Fine white cement for wall putty, tile joints and decorative finishes.", None),
    (0, "Bricks & Blocks", "Red Clay Bricks", "9 × 4 × 3 in, Class A", "piece", 8, 6000,
     "Well-burnt standard size bricks. Delivered in lots of 500.", None),
    (0, "Bricks & Blocks", "AAC Block", "600 × 200 × 100 mm", "piece", 62, 900,
     "Lightweight autoclaved aerated concrete block. Faster to lay, better insulation.", None),
    (2, "Bricks & Blocks", "Fly Ash Bricks", "230 × 110 × 75 mm", "piece", 6, 8000,
     "Uniform, strong bricks made from fly ash. Less plaster needed.", None),
    (0, "Steel & Iron", "TMT Bar Fe 500D", "12 mm", "kg", 62, 4000,
     "Earthquake-resistant ribbed reinforcement bar. Sold by weight.", 6),
    (2, "Steel & Iron", "TMT Bar Fe 500D", "8 mm", "kg", 64, 2500,
     "Ribbed reinforcement bar for slabs, stirrups and lintels. Sold by weight.", 6),
    (0, "Steel & Iron", "Binding Wire", "18 gauge", "kg", 85, 120,
     "Soft annealed wire for tying reinforcement bars.", None),
    (2, "Steel & Iron", "MS Angle", "40 × 40 × 5 mm, 6 m", "piece", 1450, 40,
     "Mild steel angle for frames, grills and supports.", None),
    (0, "Sand & Aggregates", "River Sand", "Washed, fine", "cu ft", 55, 1200,
     "Washed river sand for plaster and concrete.", None),
    (0, "Sand & Aggregates", "20 mm Aggregate", "Crushed stone", "cu ft", 48, 1500,
     "Crushed stone aggregate for concrete and road base.", None),
    (2, "Sand & Aggregates", "M-Sand", "Plastering grade", "cu ft", 42, 900,
     "Manufactured sand, consistent grading and free of silt.", None),
    (1, "Paints", "Exterior Emulsion, White", "20 L bucket", "piece", 4800, 25,
     "Weather-resistant exterior wall paint with a smooth matt finish.", None),
    (1, "Paints", "Wall Putty", "20 kg bag", "bag", 780, 60,
     "White cement based wall putty for a smooth base before painting.", None),
    (1, "Paints", "Water Based Primer", "10 L bucket", "piece", 1650, 30,
     "Interior and exterior wall primer. Improves paint coverage.", None),
    (1, "Plumbing", "CPVC Pipe 1 inch", "3 m length", "piece", 320, 80,
     "Hot and cold water pipe, ISI marked.", None),
    (1, "Plumbing", "PVC Water Tank", "1000 L, triple layer", "piece", 6200, 4,
     "Triple layer water storage tank with lid.", None),
    (1, "Plumbing", "Brass Ball Valve", "1 inch", "piece", 280, 45,
     "Full-bore brass ball valve with lever handle.", None),
    (1, "Electrical", "Copper Wire 1.5 sq mm", "90 m coil, FR", "bundle", 1450, 40,
     "Flame-retardant insulated copper wire for house wiring.", None),
    (1, "Electrical", "Modular Switch Plate Set", "8 module", "set", 620, 35,
     "Switch plate with frame, ready to fit.", None),
    (2, "Electrical", "MCB 32 A", "Single pole", "piece", 210, 3,
     "Miniature circuit breaker for distribution boards.", None),
    (1, "Tiles & Flooring", "Vitrified Tile", "2 × 2 ft, glossy, 4 per box", "box", 540, 90,
     "Polished vitrified floor tile with a glossy finish.", None),
    (2, "Tiles & Flooring", "Anti-skid Bathroom Tile", "1 × 1 ft, 9 per box", "box", 360, 70,
     "Textured ceramic tile for bathrooms and balconies.", None),
    (1, "Tools & Hardware", "Claw Hammer", "1 kg, forged head", "piece", 260, 12,
     "Forged steel head with a comfortable wooden handle.", None),
    (2, "Tools & Hardware", "Measuring Tape", "5 m", "piece", 120, 50,
     "Steel tape with a locking button.", None),
    (1, "Tools & Hardware", "Cement Trowel", "10 inch", "piece", 140, 0,
     "Carbon steel trowel for plastering and finishing.", None),
    (2, "Wood & Boards", "Marine Plywood", "18 mm, 8 × 4 ft, BWP", "piece", 2150, 35,
     "Boiling water proof plywood for kitchens, wardrobes and furniture.", None),
    (2, "Wood & Boards", "Flush Door", "7 × 3 ft, 30 mm", "piece", 3400, 14,
     "Solid core flush door, ready for laminate or paint.", None),
]

MATERIAL_CATEGORY_MARGINS = {"Cement": 8, "Paints": 14, "Tools & Hardware": 18}

GROCERY_SELLERS = [
    ("Meena Joshi", "seller1@demo.local", "9876500001", "Fresh Farms Dairy"),
    ("Arjun Nair", "seller2@demo.local", "9876500002", "City Wholesale Foods"),
]

GROCERY_BUYERS = [
    ("Demo Buyer", "buyer@demo.local", "9876500003"),
    ("Priya Desai", "priya@demo.local", "9876500005"),
    ("Karan Shah", "karan@demo.local", "9876500006"),
]

GROCERY_PRODUCTS = [
    (0, "Dairy", "Amul Taaza Milk", "500 ml", "pack", 25, 60, "Toned milk, pasteurised.", 20),
    (0, "Dairy", "Amul Butter", "100 g", "pack", 52, 30, "Salted table butter.", 15),
    (0, "Dairy", "Farm Eggs", "6 pcs", "pack", 42, 40, "Fresh white eggs.", 18),
    (0, "Fruits & Veg", "Banana Robusta", "Fresh", "kg", 45, 25, "Ripe and sweet.", 25),
    (0, "Fruits & Veg", "Tomato Hybrid", "500 g", "pack", 18, 35, "Firm red tomatoes.", 30),
    (0, "Fruits & Veg", "Potato", "Fresh", "kg", 22, 50, "All-purpose potatoes.", 28),
    (1, "Snacks", "Lay's Classic Salted", "52 g", "pack", 15, 80, "Crispy salted potato chips.", 35),
    (1, "Snacks", "Parle-G Biscuits", "250 g", "pack", 25, 70, "Classic glucose biscuits.", 22),
    (1, "Snacks", "Haldiram Bhujia", "200 g", "pack", 40, 45, "Crunchy spiced sev.", 25),
    (1, "Beverages", "Coca-Cola", "750 ml", "piece", 32, 55, "Chilled soft drink.", 22),
    (1, "Beverages", "Tata Tea Premium", "250 g", "pack", 95, 20, "Strong leaf tea.", 18),
    (0, "Bakery", "Britannia Brown Bread", "400 g", "pack", 35, 30, "Soft sliced brown bread.", 20),
    (1, "Instant Food", "Maggi 2-Min Noodles", "70 g", "pack", 12, 100, "Masala instant noodles.", 30),
    (1, "Staples", "Basmati Rice", "Long grain", "kg", 85, 25, "Aged basmati rice.", 15),
]

PROFILE_DATA = {
    "materials": {
        "sellers": MATERIAL_SELLERS, "buyers": MATERIAL_BUYERS, "products": MATERIAL_PRODUCTS,
        "category_margins": MATERIAL_CATEGORY_MARGINS,
    },
    "grocery": {
        "sellers": GROCERY_SELLERS, "buyers": GROCERY_BUYERS, "products": GROCERY_PRODUCTS,
        "category_margins": {},
    },
}


def _quantity(rng, profile, price, unit):
    """A believable order quantity for this kind of item."""
    if profile == "grocery":
        return rng.randint(1, 4)
    if price <= 15:
        return rng.randint(200, 1500)
    if price <= 100:
        return rng.randint(20, 300) if unit in ("kg", "cu ft", "piece") else rng.randint(5, 40)
    if unit == "bag":
        return rng.randint(5, 40)
    if price <= 700:
        return rng.randint(2, 20)
    return rng.randint(1, 4)


def ensure_demo_delivery(conn):
    """Add the delivery login to an existing demo database once."""
    if not settings.load(conn)["demo"] or conn.execute(
            "SELECT 1 FROM users WHERE email = ?", (DEMO_DELIVERY_EMAIL,)).fetchone():
        return
    conn.execute(
        "INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, 'delivery') "
        "ON CONFLICT(email) DO NOTHING",
        ("Demo Delivery", DEMO_DELIVERY_EMAIL, security.hash_password(DEMO_PASSWORD)))


def add_demo_data(conn, seed=7):
    """Add sample data. Returns True if it was added, False if skipped."""
    if conn.execute("SELECT 1 FROM users WHERE role = 'seller' LIMIT 1").fetchone():
        return False

    cfg = settings.load(conn)
    profile = cfg["profile"]
    data = PROFILE_DATA[profile]
    rng = random.Random(seed)
    password_hash = security.hash_password(DEMO_PASSWORD)

    conn.execute("BEGIN IMMEDIATE")
    try:
        seller_ids = []
        for name, email, phone, shop in data["sellers"]:
            cursor = conn.execute(
                "INSERT INTO users (name, email, password_hash, role, phone, shop_name) "
                "VALUES (?, ?, ?, 'seller', ?, ?)", (name, email, password_hash, phone, shop))
            seller_ids.append(cursor.lastrowid)
        buyers = []
        for index, (name, email, phone) in enumerate(data["buyers"]):
            address = ADDRESSES[index % len(ADDRESSES)]
            cursor = conn.execute(
                "INSERT INTO users (name, email, password_hash, role, phone, address) "
                "VALUES (?, ?, ?, 'buyer', ?, ?)", (name, email, password_hash, phone, address))
            buyers.append({"id": cursor.lastrowid, "name": name, "phone": phone,
                           "address": address})

        for category, percent in data["category_margins"].items():
            conn.execute("UPDATE categories SET margin_bp = ? WHERE name = ?",
                         (int(percent * 100), category))

        product_rows = []
        for seller, category, name, spec, unit, price, stock, description, override in data["products"]:
            category_id = conn.execute("SELECT id FROM categories WHERE name = ?",
                                       (category,)).fetchone()["id"]
            cursor = conn.execute(
                "INSERT INTO products (seller_id, category_id, name, spec, description, unit, "
                "seller_price_paise, stock, margin_override_bp) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (seller_ids[seller], category_id, name, spec, description, unit,
                 price * 100, stock, None if override is None else int(override * 100)))
            product_rows.append((cursor.lastrowid, price, unit, stock))

        # Plenty of stock while the history is created, so every order can be placed;
        # then the shelves go back to the numbers listed above.
        conn.execute("UPDATE products SET stock = 1000000")
        _add_demo_orders(conn, cfg, rng, profile, buyers, product_rows)
        for product_id, _price, _unit, stock in product_rows:
            conn.execute("UPDATE products SET stock = ? WHERE id = ?", (stock, product_id))
        _add_demo_payouts(conn, seller_ids)
        conn.execute("INSERT OR REPLACE INTO settings (key, value) VALUES ('demo_data', '1')")
        ensure_demo_delivery(conn)
        conn.execute("COMMIT")
    except BaseException:
        conn.execute("ROLLBACK")
        raise
    return True


def _add_demo_orders(conn, cfg, rng, profile, buyers, product_rows):
    """Two weeks of orders: older ones delivered (a few cancelled), today's still open."""
    moment = now()
    plan = []
    for days_back in range(13, 0, -1):
        for _ in range(rng.randint(1, 3)):
            minutes = days_back * 1440 + rng.randint(0, 600)
            plan.append((minutes, "cancelled" if rng.random() < 0.1 else "delivered"))
    for minutes, status in ((25, "placed"), (70, "placed"), (150, "confirmed"), (230, "out_for_delivery")):
        plan.append((minutes, status))

    for minutes_ago, final in plan:
        buyer = rng.choice(buyers)
        picks = rng.sample(product_rows, rng.randint(1, 4))
        items = []
        for product_id, price, unit, _stock in picks:
            items.append({"id": product_id, "qty": _quantity(rng, profile, price, unit)})
        data = {
            "items": items, "customer_name": buyer["name"], "phone": buyer["phone"],
            "address": buyer["address"], "payment_method": rng.choice(cfg["payment_methods"]),
            "note": "",
        }
        order_id = orders.create_order(conn, cfg, {"id": buyer["id"]}, data)

        placed_at = moment - timedelta(minutes=minutes_ago)
        path = {"delivered": ["confirmed", "out_for_delivery", "delivered"],
                "cancelled": ["cancelled"], "placed": [], "confirmed": ["confirmed"],
                "out_for_delivery": ["confirmed", "out_for_delivery"]}[final]
        for step in path:
            orders.change_status(conn, order_id, step,
                                 "Out of stock at the seller" if step == "cancelled" else "")

        # Spread the timeline out in the past.
        stamps = [placed_at + timedelta(minutes=offset) for offset in (0, 9, 38, 75)]
        events = conn.execute("SELECT id FROM order_events WHERE order_id = ? ORDER BY id",
                              (order_id,)).fetchall()
        for index, event in enumerate(events):
            conn.execute("UPDATE order_events SET created_at = ? WHERE id = ?",
                         (to_iso(min(stamps[min(index, 3)], moment)), event["id"]))
        last = to_iso(min(stamps[min(len(events) - 1, 3)], moment))
        conn.execute("UPDATE orders SET created_at = ?, updated_at = ? WHERE id = ?",
                     (to_iso(placed_at), last, order_id))


def _add_demo_payouts(conn, seller_ids):
    """Pay the first seller part of what is due, so the payments page has history."""
    from . import accounting
    totals = accounting.seller_totals(conn, seller_ids[0])
    amount = (totals["due_paise"] * 6 // 10) // 10000 * 10000
    if amount > 0:
        conn.execute("INSERT INTO payouts (seller_id, amount_paise, note, created_at) "
                     "VALUES (?, ?, 'Bank transfer', ?)",
                     (seller_ids[0], amount, to_iso(now() - timedelta(days=3))))
