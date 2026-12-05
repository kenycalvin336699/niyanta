"""Sessions, sign-in, permissions and the privacy wall between buyers, sellers and the owner."""

import re
import unittest

import helpers
from helpers import (ADDRESS, GOOD_PASSWORD, OWNER_EMAIL, OWNER_PASSWORD, OWNER_START_PASSWORD,
                     Client, Shop, ShopTest, has_number, keys_in, order_form, product_form,
                     reset_throttles)
from mm import seed, server

BUYER_FORBIDDEN = {
    "seller_price_paise", "seller_id", "seller", "seller_name", "seller_shop", "seller_email",
    "seller_active", "seller_role", "margin", "margin_bp", "margin_percent", "margin_source",
    "margin_override_bp", "margin_override_percent", "category_margin_bp", "profit",
    "profit_paise", "margin_paise", "global_margin_bp", "global_margin_percent", "cost",
}
SELLER_FORBIDDEN = {
    "buyer_price_paise", "customer_name", "phone", "address", "email", "buyer_id", "buyer",
    "margin", "margin_bp", "margin_percent", "margin_source", "margin_override_bp",
    "margin_override_percent", "profit", "profit_paise", "margin_paise", "total_paise",
    "subtotal_paise", "delivery_fee_paise", "payment_method", "global_margin_bp",
    "global_margin_percent",
}


# ---------------------------------------------------------------------------
class SessionsAndHeaders(ShopTest):
    def test_session_cookie_flags(self):
        client = Client(self.shop.port)
        reply = client.get("/api/session")
        self.assertEqual(reply.status, 200)
        cookie = reply.cookies_set()[0]
        self.assertTrue(cookie.startswith("mm_session="))
        for flag in ("HttpOnly", "SameSite=Lax", "Path=/"):
            self.assertIn(flag, cookie)
        self.assertNotIn("Secure", cookie)          # only added when MM_SECURE_COOKIES=1
        data = reply.json()
        self.assertIsNone(data["user"])
        self.assertTrue(data["csrf"])
        self.assertEqual(data["config"]["site_name"], "MaterialMart")
        self.assertEqual(data["config"]["profile"], "materials")

    def test_cookie_is_sent_once(self):
        client = Client(self.shop.port)
        first = client.get("/api/session").json()
        again = client.get("/api/session")
        self.assertEqual(again.cookies_set(), [])
        self.assertEqual(again.json()["csrf"], first["csrf"])

    def test_session_token_is_not_stored_in_clear(self):
        client = self.shop.client()
        token = client.cookies["mm_session"]
        conn = self.shop.db()
        try:
            hashes = [row[0] for row in conn.execute("SELECT token_hash FROM sessions")]
        finally:
            conn.close()
        self.assertNotIn(token, hashes)
        self.assertTrue(all(len(h) == 64 for h in hashes))

    def test_changes_need_the_token(self):
        client = Client(self.shop.port)
        body = {"email": "x@test.local", "password": "whatever-1"}
        # no session at all
        self.assertReply(client.post("/api/auth/login", body), 400, code="csrf")
        client.start()
        # no token / wrong token
        self.assertReply(client.post("/api/auth/login", body, csrf=False), 400, code="csrf")
        self.assertReply(client.post("/api/auth/login", body, headers={"X-CSRF-Token": "nope"}),
                         400, code="csrf")
        # the right token gets past the check (and then fails on the password)
        self.assertReply(client.post("/api/auth/login", body), 400, contains="Wrong email")

    def test_another_browsers_token_does_not_work(self):
        a, b = self.shop.client(), self.shop.client()
        self.assertReply(b.post("/api/auth/login", {"email": "x@test.local", "password": "abc12345"},
                                headers={"X-CSRF-Token": a.csrf}), 400, code="csrf")

    def test_security_headers_everywhere(self):
        client = Client(self.shop.port)
        for path in ("/api/health", "/", "/nothing.js", "/static/nothing.css", "/uploads/x"):
            reply = client.get(path)
            self.assertEqual(reply.header("X-Content-Type-Options"), "nosniff", path)
            self.assertEqual(reply.header("X-Frame-Options"), "DENY", path)
            self.assertEqual(reply.header("Referrer-Policy"), "same-origin", path)
            policy = reply.header("Content-Security-Policy") or ""
            self.assertTrue(policy, path)
            self.assertNotIn("unsafe-inline", policy, path)
            self.assertNotIn("unsafe-eval", policy, path)
        api = client.get("/api/health")
        self.assertEqual(api.header("Cache-Control"), "no-store")
        csp = api.header("Content-Security-Policy")
        self.assertIn("script-src 'self'", csp)
        self.assertIn("frame-ancestors 'none'", csp)
        self.assertIn("object-src 'none'", csp)

    def test_bad_requests_get_plain_errors(self):
        client = self.shop.client()
        url = "/api/auth/login"
        self.assertReply(client.request("POST", url, raw=b"{nope", content_type="application/json"), 400)
        self.assertReply(client.request("POST", url, raw=b"[1,2]", content_type="application/json"), 400)
        self.assertReply(client.request("POST", url, raw=b"a=b", content_type="text/plain"), 415)
        self.assertReply(client.request("POST", url, raw=b"{" + b" " * 300000 + b"}",
                                        content_type="application/json"), 413)
        missing = self.assertReply(client.get("/api/nothing-here"), 404)
        self.assertIn("error", missing.json())
        wrong = client.get("/api/auth/login")
        self.assertEqual(wrong.status, 405)
        self.assertIn("POST", wrong.header("Allow"))
        self.assertReply(client.get("/api/health%00"), 400)

    def test_errors_never_show_a_traceback(self):
        client = self.shop.client()
        for reply in (client.get("/api/orders"), client.get("/api/nothing"),
                      client.post("/api/auth/login", {"email": 5, "password": []})):
            self.assertNotIn("Traceback", reply.text)
            self.assertNotIn(".py", reply.text)

    def test_old_sessions_expire(self):
        buyer = self.shop.buyer()
        self.assertEqual(buyer.get("/api/orders").status, 200)
        conn = self.shop.db()
        try:
            conn.execute("UPDATE sessions SET created_at = '2020-01-01T00:00:00Z'")
        finally:
            conn.close()
        self.assertReply(buyer.get("/api/orders"), 401, code="login_required")


# ---------------------------------------------------------------------------
class Accounts(ShopTest):
    BASE = {"role": "buyer", "name": "Asha Rao", "email": "asha@test.local",
            "password": GOOD_PASSWORD, "phone": "9876543210", "shop_name": ""}

    def test_signup_checks_every_field(self):
        cases = [
            ({"role": "admin"}, "buy or sell"),
            ({"role": "owner"}, "buy or sell"),
            ({"name": "A"}, "at least 2"),
            ({"name": 5}, "must be text"),
            ({"email": "not-an-email"}, "valid email"),
            ({"email": "a@b"}, "valid email"),
            ({"password": "short"}, "at least 8"),
            ({"password": "asha@test.local"}, "same as your email"),
            ({"password": 12345678}, "required"),
            ({"phone": "abc"}, "Phone number"),
            ({"phone": "12"}, "Phone number"),
            ({"role": "seller", "shop_name": ""}, "Sellers must enter"),
        ]
        client = self.shop.client()
        for change, fragment in cases:
            reset_throttles()
            reply = client.post("/api/auth/signup", dict(self.BASE, **change))
            self.assertReply(reply, 400, contains=fragment)

    def test_signup_gives_a_new_session_token(self):
        client = self.shop.client()
        before = client.cookies["mm_session"]
        reply = self.assertReply(client.signup("buyer", "Fresh Buyer", "fresh@test.local"), 201)
        self.assertNotEqual(client.cookies["mm_session"], before)    # session fixation guard
        self.assertNotIn("pbkdf2", reply.text)
        self.assertEqual(client.user["role"], "buyer")
        stale = Client(self.shop.port)
        stale.cookies["mm_session"] = before
        self.assertIsNone(stale.start()["user"])                     # old token is not signed in

    def test_duplicate_email_in_any_case(self):
        self.shop.buyer(email="dupe@test.local")
        other = self.shop.client()
        self.assertReply(other.signup("buyer", "Other Person", "DUPE@Test.Local"), 409)

    def test_signup_cannot_create_an_owner_or_set_flags(self):
        client = self.shop.client()
        body = dict(self.BASE, email="sneaky@test.local", is_active=1, must_change_password=0,
                    role="buyer")
        reply = self.assertReply(client.post("/api/auth/signup", body), 201)
        self.assertEqual(reply.json()["user"]["role"], "buyer")
        self.assertFalse(reply.json()["user"]["must_change_password"])

    def test_signed_in_people_cannot_sign_up_again(self):
        buyer = self.shop.buyer()
        self.assertReply(buyer.post("/api/auth/signup", dict(self.BASE, email="again@test.local")), 400)

    def test_signup_is_rate_limited(self):
        reset_throttles()
        client = self.shop.client()
        statuses = []
        for number in range(17):
            reply = client.post("/api/auth/signup", dict(
                self.BASE, email="bulk%d@test.local" % number, name="Bulk Person"))
            statuses.append(reply.status)
            if reply.status == 201:                  # a successful sign-up signs the client in
                client = self.shop.client()
        self.assertEqual(statuses.count(201), 15)
        self.assertEqual(statuses[15:], [429, 429])

    def test_login_messages_do_not_reveal_accounts(self):
        buyer = self.shop.buyer()
        client = self.shop.client()
        wrong = client.login(buyer.email, "wrong-password-1")
        unknown = client.login("nobody@test.local", "wrong-password-1")
        self.assertEqual((wrong.status, unknown.status), (400, 400))
        self.assertEqual(wrong.json()["error"], unknown.json()["error"])

    def test_login_ignores_email_case(self):
        buyer = self.shop.buyer(email="mixed@test.local")
        client = self.shop.client()
        self.assertReply(client.login("MIXED@Test.Local", GOOD_PASSWORD), 200)

    def test_login_gives_a_new_session_token(self):
        buyer = self.shop.buyer()
        client = self.shop.client()
        before = client.cookies["mm_session"]
        self.assertReply(client.login(buyer.email, GOOD_PASSWORD), 200)
        self.assertNotEqual(client.cookies["mm_session"], before)

    def test_five_wrong_passwords_lock_that_email_for_a_while(self):
        buyer = self.shop.buyer()
        client = self.shop.client()
        for _ in range(5):
            self.assertReply(client.login(buyer.email, "wrong-password-1"), 400)
        self.assertReply(client.login(buyer.email, GOOD_PASSWORD), 429)   # even the right one
        # another email from the same place is not locked
        other = self.shop.buyer()
        self.assertReply(self.shop.client().login(other.email, GOOD_PASSWORD), 200)
        reset_throttles()
        self.assertReply(client.login(buyer.email, GOOD_PASSWORD), 200)

    def test_a_good_login_clears_the_count(self):
        buyer = self.shop.buyer()
        client = self.shop.client()
        for _ in range(4):
            client.login(buyer.email, "wrong-password-1")
        self.assertReply(client.login(buyer.email, GOOD_PASSWORD), 200)
        client.logout()
        for _ in range(4):
            self.assertReply(client.login(buyer.email, "wrong-password-1"), 400)

    def test_logout_ends_the_session(self):
        buyer = self.shop.buyer()
        old_cookie = buyer.cookies["mm_session"]
        self.assertReply(buyer.logout(), 200)
        self.assertIsNone(buyer.user)
        self.assertReply(buyer.get("/api/orders"), 401)
        stolen = Client(self.shop.port)
        stolen.cookies["mm_session"] = old_cookie
        self.assertReply(stolen.get("/api/orders"), 401)

    def test_changing_password(self):
        buyer = self.shop.buyer()
        other_device = self.shop.client()
        other_device.login(buyer.email, GOOD_PASSWORD)
        for body, fragment in (
                ({"current": "not-the-password", "new": "brand-new-pass-1"}, "current password"),
                ({"current": GOOD_PASSWORD, "new": "short"}, "at least 8"),
                ({"current": GOOD_PASSWORD, "new": GOOD_PASSWORD}, "different"),
                ({"current": GOOD_PASSWORD, "new": buyer.email}, "same as your email"),
                ({"current": GOOD_PASSWORD}, "required")):
            self.assertReply(buyer.post("/api/account/password", body), 400, contains=fragment)
        self.assertReply(buyer.post("/api/account/password",
                                    {"current": GOOD_PASSWORD, "new": "brand-new-pass-1"}), 200)
        self.assertEqual(buyer.get("/api/orders").status, 200)           # this device stays in
        self.assertEqual(other_device.get("/api/orders").status, 401)    # others are signed out
        self.assertReply(self.shop.client().login(buyer.email, GOOD_PASSWORD), 400)
        self.assertReply(self.shop.client().login(buyer.email, "brand-new-pass-1"), 200)

    def test_profile(self):
        buyer = self.shop.buyer()
        reply = buyer.post("/api/account/profile", {
            "name": "New Name", "phone": "98765 43210", "address": ADDRESS, "role": "admin",
            "is_active": 0})
        self.assertReply(reply, 200)
        user = reply.json()["user"]
        self.assertEqual((user["name"], user["phone"], user["address"]),
                         ("New Name", "98765 43210", ADDRESS))
        self.assertEqual(user["role"], "buyer")
        self.assertReply(buyer.post("/api/account/profile", {"name": "N", "phone": "98765 43210"}), 400)
        self.assertReply(buyer.post("/api/account/profile", {"name": "Okay Name", "phone": "x"}), 400)

    def test_seller_profile_needs_a_shop_name(self):
        seller = self.shop.seller()
        self.assertReply(seller.post("/api/account/profile",
                                     {"name": "Seller Name", "phone": "9876543210"}), 400,
                         contains="Shop name")
        reply = self.assertReply(seller.post("/api/account/profile", {
            "name": "Seller Name", "phone": "9876543210", "shop_name": "Renamed Supplies"}), 200)
        self.assertEqual(reply.json()["user"]["shop_name"], "Renamed Supplies")

    def test_text_is_cleaned(self):
        client = self.shop.client()
        reply = client.signup("buyer", "  Spaced \x00 Out\x07  ", "clean@test.local")
        self.assertReply(reply, 201)
        self.assertEqual(client.user["name"], "Spaced Out")


# ---------------------------------------------------------------------------
class OwnerFirstLogin(unittest.TestCase):
    def test_starter_password_must_be_changed(self):
        shop = Shop()
        self.addCleanup(shop.close)
        reset_throttles()
        owner = shop.client()
        login = owner.login(OWNER_EMAIL, OWNER_START_PASSWORD)
        self.assertEqual(login.status, 200)
        self.assertTrue(owner.user["must_change_password"])

        for path in ("/api/admin/summary", "/api/admin/orders", "/api/admin/settings",
                     "/api/admin/pricing", "/api/admin/users"):
            reply = owner.get(path)
            self.assertEqual(reply.status, 403, path)
            self.assertEqual(reply.json()["code"], "password_change_required")
        self.assertEqual(owner.put("/api/admin/settings", {"site_name": "Hacked"}).status, 403)
        self.assertEqual(owner.get("/api/session").status, 200)

        bad = (
            {"current": "nope-nope-1", "new": OWNER_PASSWORD},
            {"current": OWNER_START_PASSWORD, "new": OWNER_START_PASSWORD},
            {"current": OWNER_START_PASSWORD, "new": "short"},
        )
        for body in bad:
            self.assertEqual(owner.post("/api/account/password", body).status, 400)
        done = owner.post("/api/account/password",
                          {"current": OWNER_START_PASSWORD, "new": OWNER_PASSWORD})
        self.assertEqual(done.status, 200)
        self.assertFalse(done.json()["user"]["must_change_password"])
        self.assertEqual(owner.get("/api/admin/summary").status, 200)

        again = shop.client()
        self.assertEqual(again.login(OWNER_EMAIL, OWNER_START_PASSWORD).status, 400)
        self.assertEqual(again.login(OWNER_EMAIL, OWNER_PASSWORD).status, 200)
        self.assertFalse(again.user["must_change_password"])

    def test_the_owner_can_sign_out_while_a_change_is_pending(self):
        shop = Shop()
        self.addCleanup(shop.close)
        owner = shop.client()
        owner.login(OWNER_EMAIL, OWNER_START_PASSWORD)
        self.assertEqual(owner.logout().status, 200)


# ---------------------------------------------------------------------------
class PermissionMatrix(unittest.TestCase):
    """Every protected route, tried by every kind of visitor."""

    @classmethod
    def setUpClass(cls):
        cls.shop = Shop()
        cls.clients = {
            "anon": cls.shop.client(), "buyer": cls.shop.buyer(),
            "seller": cls.shop.seller(), "admin": cls.shop.owner()}

    @classmethod
    def tearDownClass(cls):
        cls.shop.close()

    def setUp(self):
        reset_throttles()

    @staticmethod
    def concrete(pattern):
        return re.sub(r"<\w+>", "x", re.sub(r"<int:\w+>", "1", pattern))

    def test_there_are_many_routes(self):
        protected = [r for r in server.ROUTES if r.roles is not None]
        self.assertGreater(len(server.ROUTES), 40)
        self.assertGreater(len(protected), 30)

    def test_no_two_routes_share_a_method_and_pattern(self):
        seen = set()
        for r in server.ROUTES:
            key = (r.method, r.pattern)
            self.assertNotIn(key, seen)
            seen.add(key)

    def test_every_protected_route_checks_who_you_are(self):
        problems = []
        for r in server.ROUTES:
            if r.roles is None:
                continue
            allowed = ("buyer", "seller", "admin") if r.roles == "login" else tuple(r.roles)
            path = self.concrete(r.pattern)
            body = None if r.method == "GET" else {}
            for who, client in self.clients.items():
                status = client.request(r.method, path, body=body).status
                if who == "anon":
                    ok = status == 401
                elif who in allowed:
                    ok = status not in (401, 403)
                else:
                    ok = status == 403
                if not ok:
                    problems.append("%s %s as %s -> %d" % (r.method, r.pattern, who, status))
        self.assertEqual(problems, [])

    def test_every_change_needs_the_security_token(self):
        problems = []
        for r in server.ROUTES:
            if r.roles is None or r.method == "GET":
                continue
            who = "admin" if r.roles != "login" and "admin" in r.roles else (
                "buyer" if r.roles == "login" or "buyer" in r.roles else "seller")
            reply = self.clients[who].request(r.method, self.concrete(r.pattern), body={}, csrf=False)
            if reply.status != 400 or reply.json().get("code") != "csrf":
                problems.append("%s %s -> %d" % (r.method, r.pattern, reply.status))
        self.assertEqual(problems, [])

    def test_public_changes_need_the_security_token_too(self):
        for r in server.ROUTES:
            if r.roles is None and r.method != "GET":
                reply = self.clients["anon"].request(r.method, self.concrete(r.pattern), body={}, csrf=False)
                self.assertEqual(reply.status, 400, r.pattern)
                self.assertEqual(reply.json()["code"], "csrf", r.pattern)

    def test_blocked_people_are_signed_out_at_once(self):
        buyer = self.shop.buyer()
        self.assertEqual(buyer.get("/api/orders").status, 200)
        owner = self.clients["admin"]
        found = owner.get("/api/admin/users?q=" + buyer.email).json()["users"]
        self.assertEqual(len(found), 1)
        self.assertEqual(owner.patch("/api/admin/users/%d" % found[0]["id"], {"is_active": False}).status, 200)
        self.assertEqual(buyer.get("/api/orders").status, 401)
        login = self.shop.client().login(buyer.email, GOOD_PASSWORD)
        self.assertEqual(login.status, 403)
        self.assertEqual(login.json()["code"], "blocked")
        owner.patch("/api/admin/users/%d" % found[0]["id"], {"is_active": True})
        self.assertEqual(self.shop.client().login(buyer.email, GOOD_PASSWORD).status, 200)


# ---------------------------------------------------------------------------
class PrivacyWall(ShopTest):
    """Buyers never learn seller prices or margins; sellers never learn buyer prices."""

    DEMO = True

    @classmethod
    def setUpClass(cls):
        super(PrivacyWall, cls).setUpClass()
        cls.owner = cls.shop.owner()
        cls.buyer = cls.shop.client()
        cls.buyer.login("buyer@demo.local", seed.DEMO_PASSWORD)
        cls.seller = cls.shop.client()
        cls.seller.login("seller1@demo.local", seed.DEMO_PASSWORD)

    def test_what_buyers_receive_has_no_seller_data(self):
        anon = self.shop.client()
        replies = [anon.get("/api/catalog"), anon.get("/api/session"),
                   self.buyer.get("/api/session"), self.buyer.get("/api/orders")]
        orders = replies[-1].json()["orders"]
        self.assertTrue(orders, "the demo buyer should have orders")
        for order in orders[:6]:
            replies.append(self.buyer.get("/api/orders/%d" % order["id"]))
        for reply in replies:
            self.assertEqual(reply.status, 200)
            self.assertEqual(keys_in(reply.json()) & BUYER_FORBIDDEN, set(), reply.text[:200])

    def test_what_sellers_receive_has_no_buyer_data(self):
        for path in ("/api/seller/summary", "/api/seller/products", "/api/seller/orders",
                     "/api/seller/earnings"):
            reply = self.seller.get(path)
            self.assertEqual(reply.status, 200, path)
            self.assertEqual(keys_in(reply.json()) & SELLER_FORBIDDEN, set(), path)
        lines = self.seller.get("/api/seller/orders").json()["lines"]
        self.assertTrue(lines)

    def test_the_owner_sees_everything(self):
        product = self.owner.get("/api/admin/products").json()["products"][0]
        for key in ("seller_price_paise", "buyer_price_paise", "profit_paise", "margin_percent",
                    "margin_source", "seller_shop"):
            self.assertIn(key, product)
        order = self.owner.get("/api/admin/orders?limit=1").json()["orders"][0]
        self.assertIn("margin_paise", order)
        self.assertIn("profit_paise", order["items"][0])
        self.assertIn("seller_price_paise", order["items"][0])

    def test_a_sellers_own_price_stays_out_of_every_buyer_answer(self):
        seller = self.shop.seller(shop="Privacy Test Co")
        made = seller.post("/api/seller/products", product_form(name="Privacy Cement", price_paise=13777, stock=50))
        self.assertReply(made, 201)
        pid = made.json()["product"]["id"]
        self.assertEqual(made.json()["product"]["price_paise"], 13777)

        buyer = self.shop.buyer()
        placed = self.assertReply(buyer.post("/api/orders", order_form([{"id": pid, "qty": 2}])), 201)
        buyer_price = placed.json()["order"]["items"][0]["price_paise"]
        self.assertEqual(buyer_price, 14900)        # Cement is set to +8%: 137.77 -> 148.79 -> Rs 149

        buyer_text = " ".join([placed.text, buyer.get("/api/orders").text,
                               self.shop.client().get("/api/catalog").text])
        self.assertFalse(has_number(buyer_text, 13777))
        self.assertFalse(has_number(buyer_text, 27554))         # the seller's earnings for the order

        seller_text = " ".join(seller.get(p).text for p in (
            "/api/seller/summary", "/api/seller/products", "/api/seller/orders", "/api/seller/earnings"))
        self.assertTrue(has_number(seller_text, 13777))
        self.assertFalse(has_number(seller_text, 14900))
        self.assertFalse(has_number(seller_text, 29800))        # the buyer's line total

        admin_text = self.owner.get("/api/admin/products").text + self.owner.get("/api/admin/orders").text
        self.assertTrue(has_number(admin_text, 13777))
        self.assertTrue(has_number(admin_text, 14900))

    def test_sellers_see_only_their_own_items(self):
        mine = {p["id"] for p in self.seller.get("/api/seller/products").json()["products"]}
        everything = self.owner.get("/api/admin/products").json()["products"]
        theirs = {p["id"] for p in everything if p["seller_shop"] != "Patel Building Supplies"}
        self.assertTrue(mine and theirs)
        self.assertFalse(mine & theirs)
        stranger = sorted(theirs)[0]
        form = product_form(name="Taken Over")
        self.assertEqual(self.seller.put("/api/seller/products/%d" % stranger, form).status, 404)
        self.assertEqual(self.seller.patch("/api/seller/products/%d" % stranger, {"stock": 0}).status, 404)
        self.assertEqual(self.seller.delete("/api/seller/products/%d" % stranger).status, 404)

    def test_a_blocked_sellers_items_disappear_and_cannot_be_ordered(self):
        seller = self.shop.seller(shop="Soon Blocked")
        pid = seller.post("/api/seller/products", product_form(name="Blockable", stock=20)).json()["product"]["id"]
        anon = self.shop.client()

        def listed():
            return pid in {p["id"] for p in anon.get("/api/catalog").json()["products"]}

        self.assertTrue(listed())
        sid = self.owner.get("/api/admin/users?q=" + seller.email).json()["users"][0]["id"]
        self.owner.patch("/api/admin/users/%d" % sid, {"is_active": False})
        self.assertFalse(listed())
        reply = self.buyer.post("/api/orders", order_form([{"id": pid, "qty": 1}]))
        self.assertReply(reply, 409, code="cart_changed")
        self.owner.patch("/api/admin/users/%d" % sid, {"is_active": True})
        self.assertTrue(listed())

    def test_buyer_cannot_use_seller_or_owner_pages(self):
        for path in ("/api/seller/summary", "/api/admin/summary", "/api/admin/orders"):
            self.assertEqual(self.buyer.get(path).status, 403)
        for path in ("/api/orders", "/api/admin/summary"):
            self.assertEqual(self.seller.get(path).status, 403)


if __name__ == "__main__":
    unittest.main()
