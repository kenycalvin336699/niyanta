"""
Server settings.

This file is only about HOW THE SERVER RUNS (port, where data is kept, owner
login). Everything about the SHOP (name, delivery fee, margins, categories)
is changed inside the website: sign in as the owner, then open Settings and
Pricing.

Any value here can also be set with an environment variable, for example:

    MM_PORT=9000 python app.py          (Mac / Linux)
    set MM_PORT=9000                    (Windows Command Prompt, then run app.py)
"""

import os

BASE_DIR = os.path.dirname(os.path.abspath(__file__))

# ---------------------------------------------------------------------------
# Server
# ---------------------------------------------------------------------------
# 127.0.0.1 means "only this computer". Use 0.0.0.0 so phones and other
# computers on your Wi-Fi can open the site (see MANUAL.md).
HOST = os.environ.get("MM_HOST", "127.0.0.1")
PORT = int(os.environ.get("MM_PORT", "8000"))

# Set MM_SECURE_COOKIES=1 once the site is served over https.
SECURE_COOKIES = os.environ.get("MM_SECURE_COOKIES", "") == "1"

# Set MM_TRUST_PROXY=1 only when the site sits behind a reverse proxy such as
# Caddy or nginx. Then the real visitor address is read from X-Forwarded-For.
TRUST_PROXY = os.environ.get("MM_TRUST_PROXY", "") == "1"

# ---------------------------------------------------------------------------
# What the shop sells: "materials" or "grocery".
# Only used the very first time the app runs (it is saved in the database).
# ---------------------------------------------------------------------------
PROFILE = os.environ.get("MM_PROFILE", "materials")

# ---------------------------------------------------------------------------
# Where your data lives. Back up this whole folder (see MANUAL.md).
# ---------------------------------------------------------------------------
DATA_DIR = os.environ.get("MM_DATA_DIR", os.path.join(BASE_DIR, "data"))
DATABASE_PATH = os.environ.get("MM_DATABASE", os.path.join(DATA_DIR, "store.db"))
UPLOAD_DIR = os.environ.get("MM_UPLOAD_DIR", os.path.join(DATA_DIR, "uploads"))

# Largest photo a seller can upload, in bytes (PNG, JPG, GIF or WebP).
MAX_UPLOAD_BYTES = 4 * 1024 * 1024

# ---------------------------------------------------------------------------
# The owner account. Created automatically the first time the app runs.
# If you keep the starter password you are asked to change it at first login.
# ---------------------------------------------------------------------------
ADMIN_NAME = os.environ.get("MM_ADMIN_NAME", "Owner")
ADMIN_EMAIL = os.environ.get("MM_ADMIN_EMAIL", "admin@materialmart.local")
DEFAULT_ADMIN_PASSWORD = "admin12345"
ADMIN_PASSWORD = os.environ.get("MM_ADMIN_PASSWORD", DEFAULT_ADMIN_PASSWORD)

# ---------------------------------------------------------------------------
# Login sessions
# ---------------------------------------------------------------------------
SESSION_DAYS = 14
