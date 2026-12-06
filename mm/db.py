"""
Database: the table layout, the connection helper and first-run setup.

Everything is stored in one SQLite file (see DATABASE_PATH in config.py).
SQLite ships with Python, so there is nothing to install.

Rules the tables follow:
  * Money is whole paise (integers). Rs 125.50 is 12550.
  * Margins are whole basis points. 12.5% is 1250.
  * Times are UTC text like 2026-11-30T07:11:00Z. The browser shows them in
    the visitor's own time zone.
  * Order lines remember the prices at the time of purchase, so editing a
    margin later never rewrites history.
"""

import os
import sqlite3

import config
from . import profiles, security

SCHEMA_VERSION = 3

NOW_SQL = "(strftime('%Y-%m-%dT%H:%M:%SZ','now'))"

USERS_SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id                   INTEGER PRIMARY KEY AUTOINCREMENT,
    name                 TEXT NOT NULL,
    email                TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash        TEXT NOT NULL,
    role                 TEXT NOT NULL CHECK (role IN ('buyer', 'seller', 'admin', 'delivery')),
    phone                TEXT NOT NULL DEFAULT '',
    shop_name            TEXT NOT NULL DEFAULT '',
    address              TEXT NOT NULL DEFAULT '',
    is_active            INTEGER NOT NULL DEFAULT 1,
    must_change_password INTEGER NOT NULL DEFAULT 0,
    created_at           TEXT NOT NULL DEFAULT %(now)s
);

""" % {"now": NOW_SQL}

SCHEMA = USERS_SCHEMA + """
CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    INTEGER REFERENCES users(id) ON DELETE CASCADE,
    csrf_token TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT %(now)s
);

CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- margin_bp is NULL when the category just uses the global margin.
CREATE TABLE IF NOT EXISTS categories (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    name      TEXT NOT NULL UNIQUE COLLATE NOCASE,
    emoji     TEXT NOT NULL DEFAULT '\U0001F4E6',
    hue       INTEGER NOT NULL DEFAULT 0,
    margin_bp INTEGER
);

-- seller_price_paise is what the SELLER asked for (buyers never see it).
-- margin_override_bp is NULL unless the owner set a margin for this product.
CREATE TABLE IF NOT EXISTS products (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    seller_id          INTEGER NOT NULL REFERENCES users(id),
    category_id        INTEGER NOT NULL REFERENCES categories(id),
    name               TEXT NOT NULL,
    spec               TEXT NOT NULL DEFAULT '',
    description        TEXT NOT NULL DEFAULT '',
    unit               TEXT NOT NULL,
    seller_price_paise INTEGER NOT NULL CHECK (seller_price_paise > 0),
    stock              INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
    image_url          TEXT NOT NULL DEFAULT '',
    margin_override_bp INTEGER,
    is_active          INTEGER NOT NULL DEFAULT 1,
    created_at         TEXT NOT NULL DEFAULT %(now)s,
    updated_at         TEXT NOT NULL DEFAULT %(now)s
);

CREATE TABLE IF NOT EXISTS orders (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    buyer_id           INTEGER NOT NULL REFERENCES users(id),
    customer_name      TEXT NOT NULL,
    phone              TEXT NOT NULL,
    address            TEXT NOT NULL,
    note               TEXT NOT NULL DEFAULT '',
    status             TEXT NOT NULL DEFAULT 'placed',
    payment_method     TEXT NOT NULL DEFAULT 'Cash on delivery',
    subtotal_paise     INTEGER NOT NULL,
    delivery_fee_paise INTEGER NOT NULL,
    total_paise        INTEGER NOT NULL,
    gst_rate_bp        INTEGER NOT NULL DEFAULT 0,
    gst_paise          INTEGER NOT NULL DEFAULT 0,
    created_at         TEXT NOT NULL DEFAULT %(now)s,
    updated_at         TEXT NOT NULL DEFAULT %(now)s
);

CREATE TABLE IF NOT EXISTS delivery_assignments (
    order_id    INTEGER PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
    delivery_id INTEGER NOT NULL REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_delivery_person ON delivery_assignments(delivery_id);

CREATE TABLE IF NOT EXISTS order_items (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id           INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    product_id         INTEGER NOT NULL,
    seller_id          INTEGER NOT NULL,
    product_name       TEXT NOT NULL,
    unit               TEXT NOT NULL,
    quantity           INTEGER NOT NULL CHECK (quantity > 0),
    buyer_price_paise  INTEGER NOT NULL,
    seller_price_paise INTEGER NOT NULL
);

-- One row each time an order changes status: this is the tracking timeline.
CREATE TABLE IF NOT EXISTS order_events (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id   INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    status     TEXT NOT NULL,
    note       TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT %(now)s
);

-- Money the owner has paid out to a seller (for delivered orders).
CREATE TABLE IF NOT EXISTS payouts (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    seller_id    INTEGER NOT NULL REFERENCES users(id),
    amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
    note         TEXT NOT NULL DEFAULT '',
    created_at   TEXT NOT NULL DEFAULT %(now)s
);

CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
CREATE INDEX IF NOT EXISTS idx_products_seller   ON products(seller_id);
CREATE INDEX IF NOT EXISTS idx_items_order       ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_items_seller      ON order_items(seller_id);
CREATE INDEX IF NOT EXISTS idx_items_product     ON order_items(product_id);
CREATE INDEX IF NOT EXISTS idx_orders_buyer      ON orders(buyer_id);
CREATE INDEX IF NOT EXISTS idx_orders_status     ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_created    ON orders(created_at);
CREATE INDEX IF NOT EXISTS idx_events_order      ON order_events(order_id);
CREATE INDEX IF NOT EXISTS idx_payouts_seller    ON payouts(seller_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user     ON sessions(user_id);
""" % {"now": NOW_SQL}


def connect(path=None):
    """Open a database connection.

    isolation_level=None means we control transactions ourselves: the server
    wraps every change in one transaction, so it saves completely or not at all.
    """
    path = path or config.DATABASE_PATH
    folder = os.path.dirname(os.path.abspath(path))
    os.makedirs(folder, exist_ok=True)
    conn = sqlite3.connect(path, timeout=15, isolation_level=None)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("PRAGMA synchronous = NORMAL")
    conn.execute("PRAGMA busy_timeout = 15000")
    return conn


# ---------------------------------------------------------------------------
# First-run setup
# ---------------------------------------------------------------------------
def migrate_users(conn):
    # Rebuild the role check while keeping references to the users table intact.
    conn.execute("PRAGMA foreign_keys = OFF")
    conn.execute("BEGIN IMMEDIATE")
    try:
        if conn.execute("PRAGMA user_version").fetchone()[0] == 1:
            sequence = conn.execute("SELECT seq FROM sqlite_sequence WHERE name = 'users'").fetchone()
            conn.execute(USERS_SCHEMA.replace("EXISTS users (", "EXISTS users_new (", 1))
            conn.execute("INSERT INTO users_new SELECT * FROM users")
            conn.execute("DROP TABLE users")
            conn.execute("ALTER TABLE users_new RENAME TO users")
            if sequence:
                conn.execute("DELETE FROM sqlite_sequence WHERE name = 'users'")
                conn.execute("INSERT INTO sqlite_sequence (name, seq) VALUES ('users', ?)", (sequence[0],))
            if conn.execute("PRAGMA foreign_key_check").fetchone():
                raise RuntimeError("Existing database references could not be preserved.")
            conn.execute("PRAGMA user_version = 2")
        conn.execute("COMMIT")
    except BaseException:
        conn.execute("ROLLBACK")
        raise
    finally:
        conn.execute("PRAGMA foreign_keys = ON")


def init_db(conn, profile_key=None):
    """Create tables, categories, starting settings and the owner account.

    Safe to run on every start: it only fills in what is missing.
    """
    version = conn.execute("PRAGMA user_version").fetchone()[0]
    if version > SCHEMA_VERSION:
        raise RuntimeError(
            "This data file was made by a newer version of the app. "
            "Please use the newer version."
        )
    if version == 1:
        migrate_users(conn)
    conn.executescript(SCHEMA)
    conn.execute("BEGIN IMMEDIATE")
    try:
        columns = {row["name"] for row in conn.execute("PRAGMA table_info(orders)")}
        for column in ("gst_rate_bp", "gst_paise"):
            if column not in columns:
                conn.execute("ALTER TABLE orders ADD COLUMN %s INTEGER NOT NULL DEFAULT 0" % column)
        conn.execute("PRAGMA user_version = %d" % SCHEMA_VERSION)
        has_profile = conn.execute(
            "SELECT 1 FROM settings WHERE key = 'profile'").fetchone()
        if not has_profile:
            profile = profiles.get(profile_key or config.PROFILE)
            for key in ("site_name", "tagline", "delivery_promise", "board_title",
                        "delivery_fee_paise", "free_delivery_above_paise",
                        "global_margin_bp", "low_stock_threshold"):
                conn.execute("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)",
                             (key, str(profile[key])))
            conn.execute("INSERT OR IGNORE INTO settings (key, value) VALUES ('round_up', '1')")
            conn.execute("INSERT OR IGNORE INTO settings (key, value) VALUES ('profile', ?)",
                         (profile["key"],))
            for name, emoji, hue in profile["categories"]:
                conn.execute(
                    "INSERT OR IGNORE INTO categories (name, emoji, hue) VALUES (?, ?, ?)",
                    (name, emoji, hue))

        has_admin = conn.execute(
            "SELECT 1 FROM users WHERE role = 'admin' LIMIT 1").fetchone()
        if not has_admin:
            password = config.ADMIN_PASSWORD
            conn.execute(
                "INSERT INTO users (name, email, password_hash, role, must_change_password) "
                "VALUES (?, ?, ?, 'admin', ?)",
                (config.ADMIN_NAME, config.ADMIN_EMAIL.lower(),
                 security.hash_password(password),
                 1 if password == config.DEFAULT_ADMIN_PASSWORD else 0))
        security.purge_old_sessions(conn)
        conn.execute("COMMIT")
    except BaseException:
        conn.execute("ROLLBACK")
        raise
