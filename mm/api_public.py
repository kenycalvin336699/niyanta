"""
Endpoints for everyone: the session, the shop catalogue, signing up and in,
and the account page.
"""

from . import catalog, orders, security, settings
from .server import route
from .util import (EMAIL_PATTERN, ApiError, check_phone, text_field)

login_throttle = security.Throttle(max_events=5, window_seconds=300)
signup_throttle = security.Throttle(max_events=15, window_seconds=3600)


def user_json(user):
    return {
        "id": user["id"],
        "name": user["name"],
        "email": user["email"],
        "role": user["role"],
        "phone": user["phone"],
        "shop_name": user["shop_name"],
        "address": user["address"],
        "must_change_password": bool(user["must_change_password"]),
    }


def session_payload(req):
    return {
        "user": user_json(req.user) if req.user else None,
        "csrf": req.csrf_token,
    }


def read_password(data, key="password", label="Password"):
    value = data.get(key)
    if not isinstance(value, str) or not value:
        raise ApiError(400, "%s is required." % label)
    if len(value) > 200:
        raise ApiError(400, "%s is too long." % label)
    return value


def check_new_password(password, email=""):
    if len(password) < 8:
        raise ApiError(400, "The password must be at least 8 characters.")
    if email and password.lower() == email.lower():
        raise ApiError(400, "The password cannot be the same as your email.")


# ---------------------------------------------------------------------------
# Session and shop front
# ---------------------------------------------------------------------------
@route("GET", "/api/health")
def health(req):
    return {"ok": True}


@route("GET", "/api/session")
def session_info(req):
    """The first call the website makes: who is signed in, the security token
    for changes, and the shop's public settings."""
    payload = session_payload(req)
    payload["config"] = settings.public(req.cfg)
    payload["config"]["statuses"] = [list(pair) for pair in orders.STATUSES]
    return payload


@route("GET", "/api/catalog")
def shop_catalog(req):
    return catalog.public_catalog(req.db, req.cfg)


# ---------------------------------------------------------------------------
# Sign up, sign in, sign out
# ---------------------------------------------------------------------------
@route("POST", "/api/auth/signup")
def signup(req):
    if req.user:
        raise ApiError(400, "You are already signed in.")
    data = req.json()
    if signup_throttle.blocked(req.client_ip):
        raise ApiError(429, "Too many new accounts from this device. Please try again later.")
    signup_throttle.record(req.client_ip)

    role = text_field(data, "role", "Account type", 1, 10)
    if req.account_role and role != req.account_role:
        raise ApiError(403, "Only buyer accounts can be created in the Buyer app.", code="app_role")
    if role not in ("buyer", "seller"):
        raise ApiError(400, "Choose whether you want to buy or sell.")
    name = text_field(data, "name", "Name", 2, 80)
    email = text_field(data, "email", "Email", 1, 254).lower()
    if not EMAIL_PATTERN.match(email):
        raise ApiError(400, "Please enter a valid email address.")
    phone = check_phone(text_field(data, "phone", "Phone number", 1, 18))
    shop_name = text_field(data, "shop_name", "Shop name", 0, 80)
    if role == "seller" and len(shop_name) < 2:
        raise ApiError(400, "Sellers must enter a shop or business name.")
    password = read_password(data)
    check_new_password(password, email)
    if req.db.execute("SELECT 1 FROM users WHERE email = ?", (email,)).fetchone():
        raise ApiError(409, "An account with this email already exists. Try signing in.")

    cursor = req.db.execute(
        "INSERT INTO users (name, email, password_hash, role, phone, shop_name) "
        "VALUES (?, ?, ?, ?, ?, ?)",
        (name, email, security.hash_password(password), role, phone,
         shop_name if role == "seller" else ""))
    req.login(cursor.lastrowid)
    req.user = dict(req.db.execute("SELECT * FROM users WHERE id = ?",
                                   (cursor.lastrowid,)).fetchone())
    return 201, session_payload(req)


@route("POST", "/api/auth/login")
def login(req):
    data = req.json()
    email = text_field(data, "email", "Email", 1, 254).lower()
    password = read_password(data)
    throttle_key = "%s|%s" % (req.client_ip, email)
    if login_throttle.blocked(throttle_key):
        raise ApiError(429, "Too many wrong attempts. Please wait a few minutes and try again.")

    user = req.db.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
    # Always do the same amount of work, so timing never reveals which emails exist.
    password_ok = security.verify_password(
        password, user["password_hash"] if user else security.DUMMY_HASH)
    if user is None or not password_ok:
        login_throttle.record(throttle_key)
        raise ApiError(400, "Wrong email or password.")
    if req.account_role and user["role"] != req.account_role:
        raise ApiError(403, "Only buyer accounts can sign in to the Buyer app.", code="app_role")
    if not user["is_active"]:
        raise ApiError(403, "This account is blocked. Please contact the shop.", code="blocked")

    login_throttle.reset(throttle_key)
    req.login(user["id"])
    req.user = dict(user)
    return session_payload(req)


@route("POST", "/api/auth/logout")
def logout(req):
    req.logout()
    return {"user": None, "csrf": req.csrf_token}


# ---------------------------------------------------------------------------
# Account
# ---------------------------------------------------------------------------
@route("POST", "/api/account/profile", roles="login")
def update_profile(req):
    data = req.json()
    user = req.user
    name = text_field(data, "name", "Name", 2, 80)
    phone = check_phone(text_field(data, "phone", "Phone number", 1, 18))
    address = text_field(data, "address", "Address", 0, 400, multiline=True)
    shop_name = user["shop_name"]
    if user["role"] == "seller":
        shop_name = text_field(data, "shop_name", "Shop name", 2, 80)
    req.db.execute("UPDATE users SET name = ?, phone = ?, address = ?, shop_name = ? WHERE id = ?",
                   (name, phone, address, shop_name, user["id"]))
    row = req.db.execute("SELECT * FROM users WHERE id = ?", (user["id"],)).fetchone()
    return {"user": user_json(row)}


@route("POST", "/api/account/password", roles="login")
def change_password(req):
    data = req.json()
    current = read_password(data, "current", "Current password")
    new = read_password(data, "new", "New password")
    if not security.verify_password(current, req.user["password_hash"]):
        raise ApiError(400, "Your current password is not correct.")
    check_new_password(new, req.user["email"])
    if new == current:
        raise ApiError(400, "Please choose a password that is different from the old one.")
    req.db.execute("UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?",
                   (security.hash_password(new), req.user["id"]))
    security.delete_user_sessions(req.db, req.user["id"], keep_token=req.token)
    row = req.db.execute("SELECT * FROM users WHERE id = ?", (req.user["id"],)).fetchone()
    return {"user": user_json(row)}
