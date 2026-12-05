"""
Shared tools for the tests: a throw-away shop running on a real web server, and
a tiny "browser" that keeps cookies and sends the security token like the
website does.

Nothing here touches your real data: every test run uses its own temporary
folder.
"""

import atexit
import http.client
import json
import os
import shutil
import sys
import re
import tempfile
import threading
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

# One scratch folder for the whole run. This must be set BEFORE config is imported.
SCRATCH = tempfile.mkdtemp(prefix="mm-tests-")
atexit.register(shutil.rmtree, SCRATCH, True)
for _name in ("MM_DATABASE", "MM_UPLOAD_DIR", "MM_ADMIN_PASSWORD", "MM_ADMIN_EMAIL",
              "MM_SECURE_COOKIES", "MM_TRUST_PROXY", "MM_PROFILE"):
    os.environ.pop(_name, None)
os.environ["MM_DATA_DIR"] = SCRATCH

import config                                              # noqa: E402
from mm import db, seed, server                            # noqa: E402
import app                                                 # noqa: E402,F401  (registers the API)
from mm import api_public, api_seller                      # noqa: E402

# Keep the test output readable: the server normally prints every change it handles.
server.Handler.log_request = lambda self, code="-", size="-": None

OWNER_EMAIL = config.ADMIN_EMAIL
OWNER_START_PASSWORD = config.DEFAULT_ADMIN_PASSWORD
OWNER_PASSWORD = "owner-secret-77"
GOOD_PASSWORD = "correct-horse-9"
ADDRESS = "Plot 7, Test Colony, Vadodara 390001"

# A real 1x1 PNG, so upload tests send genuine image bytes.
TINY_PNG = bytes.fromhex(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489"
    "0000000d4944415478da63f8ffff3f0005fe02fea7d6050f0000000049454e44ae426082")


def reset_throttles():
    for throttle in (api_public.login_throttle, api_public.signup_throttle,
                     api_seller.upload_throttle):
        with throttle._lock:
            throttle._events.clear()


def wipe_data():
    for name in ("store.db", "store.db-wal", "store.db-shm"):
        try:
            os.remove(os.path.join(SCRATCH, name))
        except OSError:
            pass
    shutil.rmtree(os.path.join(SCRATCH, "uploads"), ignore_errors=True)
    reset_throttles()


class Reply:
    def __init__(self, status, body, headers):
        self.status = status
        self.body = body
        self.headers = headers

    @property
    def text(self):
        return self.body.decode("utf-8", "replace")

    def json(self):
        return json.loads(self.body.decode("utf-8"))

    def header(self, name, default=None):
        return self.headers.get(name, default)

    def cookies_set(self):
        return self.headers.get_all("Set-Cookie") or []


class Client:
    """One browser: its own cookies, its own security token."""

    def __init__(self, port):
        self.port = port
        self.cookies = {}
        self.csrf = None
        self.user = None

    # -- low level -------------------------------------------------------------
    def request(self, method, path, body=None, raw=None, content_type=None,
                headers=None, csrf=True):
        headers = dict(headers or {})
        if self.cookies:
            headers["Cookie"] = "; ".join("%s=%s" % item for item in self.cookies.items())
        data = None
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            headers.setdefault("Content-Type", "application/json")
        elif raw is not None:
            data = raw
            headers.setdefault("Content-Type", content_type or "application/octet-stream")
        if method not in ("GET", "HEAD") and csrf and self.csrf:
            headers.setdefault("X-CSRF-Token", self.csrf)
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=60)
        try:
            connection.request(method, path, body=data, headers=headers)
            response = connection.getresponse()
            payload = response.read()
            reply = Reply(response.status, payload, response.msg)
        finally:
            connection.close()
        for line in reply.cookies_set():
            pair = line.split(";", 1)[0]
            name, _sep, value = pair.partition("=")
            self.cookies[name.strip()] = value.strip()
        return reply

    def get(self, path, **kw):
        return self.request("GET", path, **kw)

    def post(self, path, body=None, **kw):
        return self.request("POST", path, body={} if body is None else body, **kw)

    def put(self, path, body=None, **kw):
        return self.request("PUT", path, body={} if body is None else body, **kw)

    def patch(self, path, body=None, **kw):
        return self.request("PATCH", path, body={} if body is None else body, **kw)

    def delete(self, path, **kw):
        return self.request("DELETE", path, body={}, **kw)

    # -- like the website -----------------------------------------------------
    def start(self):
        """What the website does first: ask who is signed in and get the token."""
        reply = self.get("/api/session")
        data = reply.json()
        self.csrf = data["csrf"]
        self.user = data["user"]
        return data

    def signup(self, role, name, email, password=GOOD_PASSWORD, phone="9876543210",
               shop_name=""):
        if self.csrf is None:
            self.start()
        reply = self.post("/api/auth/signup", {
            "role": role, "name": name, "email": email, "password": password,
            "phone": phone, "shop_name": shop_name})
        if reply.status == 201:
            self._take_session(reply.json())
        return reply

    def login(self, email, password):
        if self.csrf is None:
            self.start()
        reply = self.post("/api/auth/login", {"email": email, "password": password})
        if reply.status == 200:
            self._take_session(reply.json())
        return reply

    def logout(self):
        reply = self.post("/api/auth/logout")
        if reply.status == 200:
            self._take_session(reply.json())
        return reply

    def _take_session(self, data):
        self.csrf = data["csrf"]
        self.user = data["user"]


class Shop:
    """A fresh shop (database + web server) for one test class."""

    def __init__(self, profile="materials", demo=False):
        wipe_data()
        conn = db.connect()
        try:
            db.init_db(conn, profile)
            if demo:
                seed.add_demo_data(conn)
        finally:
            conn.close()
        self.httpd = server.make_server("127.0.0.1", 0)
        self.port = self.httpd.server_address[1]
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

    def close(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(5)

    def client(self):
        client = Client(self.port)
        client.start()
        return client

    def db(self):
        return db.connect()

    # -- people ---------------------------------------------------------------
    def owner(self):
        """A client signed in as the owner (changes the starter password first)."""
        client = self.client()
        reply = client.login(OWNER_EMAIL, OWNER_START_PASSWORD)
        if reply.status == 200 and client.user["must_change_password"]:
            changed = client.post("/api/account/password", {
                "current": OWNER_START_PASSWORD, "new": OWNER_PASSWORD})
            assert changed.status == 200, changed.text
        elif reply.status != 200:
            reply = client.login(OWNER_EMAIL, OWNER_PASSWORD)
            assert reply.status == 200, reply.text
        return client

    def buyer(self, name="Test Buyer", email=None):
        client = self.client()
        email = email or "buyer%d@test.local" % next_number()
        reply = client.signup("buyer", name, email)
        assert reply.status == 201, reply.text
        client.email = email
        return client

    def seller(self, name="Test Seller", shop="Test Supplies", email=None):
        client = self.client()
        email = email or "seller%d@test.local" % next_number()
        reply = client.signup("seller", name, email, shop_name=shop)
        assert reply.status == 201, reply.text
        client.email = email
        return client


_counter = [0]
_counter_lock = threading.Lock()


def next_number():
    with _counter_lock:
        _counter[0] += 1
        return _counter[0]


def product_form(category_id=1, name="Test Item", price_paise=10000, stock=100,
                 unit="bag", **extra):
    form = {"category_id": category_id, "name": name, "spec": "", "description": "",
            "unit": unit, "price_paise": price_paise, "stock": stock,
            "image_url": "", "is_active": True}
    form.update(extra)
    return form


def order_form(items, **extra):
    form = {"items": items, "customer_name": "Test Buyer", "phone": "9876543210",
            "address": ADDRESS, "payment_method": "Cash on delivery", "note": ""}
    form.update(extra)
    return form


def walk(value, path=""):
    """Every (path, key, value) inside a JSON structure, for privacy scans."""
    if isinstance(value, dict):
        for key, inner in value.items():
            yield path, key, inner
            for found in walk(inner, path + "/" + str(key)):
                yield found
    elif isinstance(value, list):
        for index, inner in enumerate(value):
            for found in walk(inner, path + "[%d]" % index):
                yield found


def keys_in(value):
    return {key for _path, key, _inner in walk(value)}


def has_number(text, number):
    """True if `number` appears in `text` as a whole number (not inside a longer one)."""
    return re.search(r"(?<!\d)%d(?!\d)" % number, text) is not None


class ShopTest(unittest.TestCase):
    """Base class: one fresh shop per test class, throttles cleared before each test."""

    PROFILE = "materials"
    DEMO = False

    @classmethod
    def setUpClass(cls):
        cls.shop = Shop(cls.PROFILE, cls.DEMO)

    @classmethod
    def tearDownClass(cls):
        cls.shop.close()

    def setUp(self):
        reset_throttles()

    def assertReply(self, reply, status, code=None, contains=None):
        self.assertEqual(reply.status, status, "%s %s" % (reply.status, reply.text[:500]))
        if code or contains:
            data = reply.json()
            if code:
                self.assertEqual(data.get("code"), code)
            if contains:
                self.assertIn(contains, data.get("error", ""))
        return reply
