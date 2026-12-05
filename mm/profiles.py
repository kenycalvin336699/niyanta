"""
Store profiles: what kind of goods the shop sells.

Your two original projects were the same idea for two kinds of goods, so one
program now runs either one. The profile is chosen once, the first time the
app starts (see MANUAL.md), and the starting values below are copied into the
database. After that, everything is changed from the Owner pages.

Each category is (name, emoji, colour number 0-11). The colour is used on the
shop front so every category is easy to recognise at a glance.
"""

PROFILES = {
    "materials": {
        "key": "materials",
        "label": "Building materials",
        "site_name": "MaterialMart",
        "tagline": "Building materials, delivered fast",
        "delivery_promise": "Delivery in 30–60 minutes",
        "board_title": "Today’s rates",
        "noun": "material",
        "search_placeholder": "Search cement, TMT bars, pipes…",
        "delivery_fee_paise": 4000,
        "free_delivery_above_paise": 500000,
        "global_margin_bp": 1000,
        "low_stock_threshold": 5,
        "units": ["bag", "kg", "ton", "piece", "box", "bundle", "litre",
                  "metre", "sq ft", "cu ft", "set"],
        "categories": [
            ("Cement", "\U0001F3D7️", 0),
            ("Bricks & Blocks", "\U0001F9F1", 1),
            ("Steel & Iron", "\U0001F529", 2),
            ("Sand & Aggregates", "⛰️", 3),
            ("Paints", "\U0001F3A8", 4),
            ("Plumbing", "\U0001F6B0", 5),
            ("Electrical", "\U0001F4A1", 6),
            ("Tiles & Flooring", "\U0001F532", 7),
            ("Tools & Hardware", "\U0001F527", 8),
            ("Wood & Boards", "\U0001F332", 9),
        ],
    },
    "grocery": {
        "key": "grocery",
        "label": "Groceries",
        "site_name": "QuickMart",
        "tagline": "Groceries in minutes",
        "delivery_promise": "Delivery in 10 minutes",
        "board_title": "Fast movers",
        "noun": "product",
        "search_placeholder": "Search milk, bread, chips…",
        "delivery_fee_paise": 2500,
        "free_delivery_above_paise": 19900,
        "global_margin_bp": 2000,
        "low_stock_threshold": 5,
        "units": ["pack", "piece", "kg", "g", "litre", "ml", "dozen", "bunch"],
        "categories": [
            ("Dairy", "\U0001F95B", 7),
            ("Fruits & Veg", "\U0001F345", 10),
            ("Snacks", "\U0001F36A", 3),
            ("Beverages", "\U0001F964", 4),
            ("Bakery", "\U0001F35E", 9),
            ("Instant Food", "\U0001F35C", 6),
            ("Staples", "\U0001F35A", 11),
        ],
    },
}

PAYMENT_METHODS = ["Cash on delivery", "UPI on delivery"]


def get(key):
    """The profile for `key`; unknown or missing keys give the default one."""
    return PROFILES.get(key) or PROFILES["materials"]
