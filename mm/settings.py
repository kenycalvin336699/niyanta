"""
Shop settings that the owner can change from the website (Owner > Settings).

They live in the `settings` table. If a value was never saved, the starting
value from the store profile (profiles.py) is used.
"""

from . import pricing, profiles
from .util import ApiError, int_field, text_field, bool_field

MAX_FEE_PAISE = 1_000_000 * 100


def load(conn):
    """All settings as one dict with proper types."""
    stored = {row["key"]: row["value"] for row in conn.execute("SELECT key, value FROM settings")}
    profile = profiles.get(stored.get("profile"))

    def text(key):
        return stored.get(key, profile[key])

    def number(key, default=None):
        try:
            return int(stored[key])
        except (KeyError, ValueError):
            return profile[key] if default is None else default

    return {
        "profile": profile["key"],
        "site_name": text("site_name"),
        "tagline": text("tagline"),
        "delivery_promise": text("delivery_promise"),
        "board_title": text("board_title"),
        "delivery_fee_paise": number("delivery_fee_paise"),
        "free_delivery_above_paise": number("free_delivery_above_paise"),
        "global_margin_bp": number("global_margin_bp"),
        "gst_rate_bp": number("gst_rate_bp", 0),
        "low_stock_threshold": number("low_stock_threshold"),
        "round_up": stored.get("round_up", "1") != "0",
        # True when sample sellers, items and orders were added (python app.py --demo).
        "demo": stored.get("demo_data") == "1",
        # These come from the profile and are not editable in the website.
        "noun": profile["noun"],
        "search_placeholder": profile["search_placeholder"],
        "units": list(profile["units"]),
        "payment_methods": list(profiles.PAYMENT_METHODS),
    }


def public(cfg):
    """The part of the settings that every visitor's browser receives."""
    return {key: cfg[key] for key in (
        "profile", "site_name", "tagline", "delivery_promise", "board_title",
        "delivery_fee_paise", "free_delivery_above_paise", "low_stock_threshold", "gst_rate_bp",
        "noun", "search_placeholder", "units", "payment_methods", "demo")}


def owner_view(cfg):
    """What the owner's Settings page shows (adds rounding and global margin)."""
    view = public(cfg)
    view["round_up"] = cfg["round_up"]
    view["global_margin_percent"] = pricing.bp_to_percent(cfg["global_margin_bp"])
    return view


def put(conn, key, value):
    conn.execute(
        "INSERT INTO settings (key, value) VALUES (?, ?) "
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (key, str(value)))


def save_from_request(conn, data):
    """Validate the owner's Settings form and store it."""
    clean = {
        "site_name": text_field(data, "site_name", "Shop name", 1, 40),
        "tagline": text_field(data, "tagline", "Tagline", 0, 80),
        "delivery_promise": text_field(data, "delivery_promise", "Delivery promise", 0, 60),
        "board_title": text_field(data, "board_title", "Rate board title", 1, 30),
        "delivery_fee_paise": int_field(data, "delivery_fee_paise", "Delivery fee",
                                        0, MAX_FEE_PAISE),
        "free_delivery_above_paise": int_field(data, "free_delivery_above_paise",
                                               "Free delivery limit", 0, MAX_FEE_PAISE * 100),
        "low_stock_threshold": int_field(data, "low_stock_threshold",
                                         "Low stock warning", 0, 100000),
        "round_up": "1" if bool_field(data, "round_up") else "0",
    }
    if "gst_rate_bp" in data:
        clean["gst_rate_bp"] = int_field(data, "gst_rate_bp", "GST rate", 0, 10000)
    for key, value in clean.items():
        put(conn, key, value)


def save_global_margin(conn, percent):
    try:
        bp = pricing.percent_to_bp(percent)
    except ValueError as problem:
        raise ApiError(400, "Global margin: %s" % problem)
    put(conn, "global_margin_bp", bp)
    return bp
