"""Uploads, file serving, many people at once, both shop types, and the start-up scripts."""

import ast
import io
import os
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import unittest
import zipfile
from unittest import mock

import helpers
from helpers import (ROOT, SCRATCH, TINY_PNG, Client, Shop, ShopTest, keys_in, order_form,
                     product_form, reset_throttles)
import config
import manage
from mm import api_seller, db, profiles, seed, server, settings

PNG_HEADER = b"\x89PNG\r\n\x1a\n"
JPEG = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00" + b"0" * 32
GIF = b"GIF89a" + b"\x01\x00\x01\x00\x00\x00\x00;" + b"0" * 16
WEBP = b"RIFF\x24\x00\x00\x00WEBPVP8 " + b"0" * 24


# ---------------------------------------------------------------------------
class Uploads(ShopTest):
    @classmethod
    def setUpClass(cls):
        super(Uploads, cls).setUpClass()
        cls.owner = cls.shop.owner()
        cls.seller = cls.shop.seller()
        cls.buyer = cls.shop.buyer()

    def upload(self, client, data, content_type="image/png"):
        return client.request("POST", "/api/upload", raw=data, content_type=content_type)

    def stored(self, url):
        return os.path.join(config.UPLOAD_DIR, url.rsplit("/", 1)[1])

    def test_a_real_photo_is_stored_and_served_safely(self):
        reply = self.assertReply(self.upload(self.seller, TINY_PNG), 201)
        url = reply.json()["url"]
        self.assertRegex(url, r"^/uploads/[0-9a-f]{32}\.png$")
        served = self.shop.client().get(url)
        self.assertEqual(served.status, 200)
        self.assertEqual(served.body, TINY_PNG)
        self.assertEqual(served.header("Content-Type"), "image/png")
        self.assertEqual(served.header("X-Content-Type-Options"), "nosniff")
        self.assertEqual(served.header("Content-Security-Policy"), "default-src 'none'; sandbox")
        self.assertIn("immutable", served.header("Cache-Control"))
        self.assertEqual([n for n in os.listdir(config.UPLOAD_DIR) if n.endswith(".part")], [])

    def test_each_format_is_recognised_by_its_bytes(self):
        for data, extension, mime in ((JPEG, "jpg", "image/jpeg"), (GIF, "gif", "image/gif"),
                                      (WEBP, "webp", "image/webp"), (TINY_PNG, "png", "image/png")):
            url = self.upload(self.seller, data, "image/" + extension).json()["url"]
            self.assertTrue(url.endswith("." + extension), url)
            self.assertEqual(self.shop.client().get(url).header("Content-Type"), mime)

    def test_the_claimed_type_is_not_trusted(self):
        reply = self.assertReply(self.upload(self.seller, TINY_PNG, "image/jpeg"), 201)
        self.assertTrue(reply.json()["url"].endswith(".png"))              # decided by the bytes
        svg = b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
        for data, claimed in ((b"just some text", "image/png"), (svg, "image/svg+xml"),
                              (svg, "image/png"), (b"<html><script>alert(1)</script>", "image/png"),
                              (b"MZ\x90\x00 an exe", "image/png"), (PNG_HEADER[:5], "image/png")):
            self.assertReply(self.upload(self.seller, data, claimed), 400)
        self.assertReply(self.upload(self.seller, b""), 400)

    def test_only_images_are_accepted_as_a_content_type(self):
        for kind in ("application/json", "text/plain", "application/octet-stream", "multipart/form-data"):
            self.assertReply(self.upload(self.seller, TINY_PNG, kind), 415)

    def test_size_limit(self):
        limit = config.MAX_UPLOAD_BYTES
        self.assertReply(self.upload(self.seller, TINY_PNG + b"\0" * (limit + 1 - len(TINY_PNG))), 413)
        self.assertReply(self.upload(self.seller, TINY_PNG + b"\0" * (limit * 2)), 413)
        ok = TINY_PNG + b"\0" * (limit - len(TINY_PNG))
        self.assertReply(self.upload(self.seller, ok), 201)

    def test_who_may_upload(self):
        self.assertReply(self.upload(self.buyer, TINY_PNG), 403)
        self.assertReply(self.upload(self.shop.client(), TINY_PNG), 401)
        self.assertReply(self.upload(self.owner, TINY_PNG), 201)

    def test_uploads_are_rate_limited(self):
        seller = self.shop.seller()
        reset_throttles()
        statuses = [self.upload(seller, TINY_PNG).status for _ in range(82)]
        self.assertEqual(statuses.count(201), 80)
        self.assertEqual(statuses[80:], [429, 429])

    def test_a_replaced_photo_is_cleaned_up_unless_still_used(self):
        first = self.upload(self.seller, TINY_PNG).json()["url"]
        second = self.upload(self.seller, TINY_PNG).json()["url"]
        a = self.seller.post("/api/seller/products", product_form(name="Photo A", image_url=first)).json()["product"]["id"]
        b = self.seller.post("/api/seller/products", product_form(name="Photo B", image_url=first)).json()["product"]["id"]
        self.assertTrue(os.path.exists(self.stored(first)))

        self.seller.put("/api/seller/products/%d" % a, product_form(name="Photo A", image_url=second))
        self.assertTrue(os.path.exists(self.stored(first)))                # B still uses it
        self.seller.put("/api/seller/products/%d" % b, product_form(name="Photo B", image_url=""))
        self.assertFalse(os.path.exists(self.stored(first)))               # nobody does now
        self.assertTrue(os.path.exists(self.stored(second)))
        self.seller.delete("/api/seller/products/%d" % a)
        self.assertFalse(os.path.exists(self.stored(second)))              # deleted with its item

    def test_unknown_or_odd_upload_names_are_not_found(self):
        client = self.shop.client()
        good = "0123456789abcdef" * 2
        for name in ("xyz.png", good + ".svg", good + ".png", good + ".PNG", good, ".png",
                     "../config.py", "%2e%2e/config.py", "..%2fconfig.py", "", "a/b.png"):
            self.assertEqual(client.get("/uploads/" + name).status, 404, name)


# ---------------------------------------------------------------------------
class FileServing(ShopTest):
    def test_path_tricks_never_reach_files_outside_static(self):
        client = self.shop.client()
        paths = ["/static/../config.py", "/static/%2e%2e/config.py", "/static/..%2fconfig.py",
                 "/static/%2e%2e%2fconfig.py", "/static/js/../../config.py", "/static//etc/passwd",
                 "/static/..\\config.py", "/static/js/..%5c..%5cconfig.py", "/static/%252e%252e/config.py",
                 "/uploads/../config.py", "/static/", "/static"]
        for path in paths:
            reply = client.get(path)
            self.assertIn(reply.status, (200, 404), path)
            self.assertNotIn("DEFAULT_ADMIN_PASSWORD", reply.text, path)
            self.assertNotIn("root:", reply.text, path)
        self.assertEqual(client.get("/static/js/%00.js").status, 400)

    def test_source_and_data_files_are_not_served(self):
        client = self.shop.client()
        for path in ("/config.py", "/app.py", "/manage.py", "/mm/db.py", "/data/store.db",
                     "/tests/helpers.py", "/README.md", "/static/../data/store.db", "/.git/config"):
            self.assertEqual(client.get(path).status, 404, path)

    def test_missing_files_are_404_not_the_app(self):
        client = self.shop.client()
        for path in ("/missing.js", "/static/missing.css", "/static/js/nothing.js"):
            reply = client.get(path)
            self.assertEqual(reply.status, 404, path)
            self.assertNotIn("<html", reply.text.lower(), path)

    def test_file_types_are_spelled_out(self):
        types = server.MIME_TYPES
        self.assertEqual(types[".js"], "text/javascript; charset=utf-8")
        self.assertEqual(types[".mjs"], "text/javascript; charset=utf-8")
        self.assertEqual(types[".css"], "text/css; charset=utf-8")
        self.assertEqual(types[".woff"], "font/woff")
        self.assertEqual(types[".svg"], "image/svg+xml")
        self.assertTrue(types[".html"].startswith("text/html"))

    def test_the_site_cannot_be_changed_with_post_put_delete(self):
        client = self.shop.client()
        for method in ("POST", "PUT", "DELETE", "PATCH"):
            self.assertEqual(client.request(method, "/", body={}).status, 405, method)

    @unittest.skipUnless(os.path.exists(server.INDEX_FILE), "the website files are not built yet")
    def test_every_page_address_opens_the_app(self):
        client = self.shop.client()
        for path in ("/", "/admin", "/orders", "/item/5", "/some/deep/page", "/seller"):
            reply = client.get(path)
            self.assertEqual(reply.status, 200, path)
            self.assertTrue(reply.header("Content-Type").startswith("text/html"), path)
            self.assertIn("<div id=\"app\"", reply.text)
        head = client.request("HEAD", "/")
        self.assertEqual((head.status, head.body), (200, b""))
        self.assertGreater(int(head.header("Content-Length")), 0)

    @unittest.skipUnless(os.path.exists(server.INDEX_FILE), "the website files are not built yet")
    def test_files_can_be_cached_with_etags(self):
        client = self.shop.client()
        first = client.get("/static/js/app.js")
        self.assertEqual(first.status, 200)
        etag = first.header("ETag")
        self.assertTrue(etag)
        again = client.get("/static/js/app.js", headers={"If-None-Match": etag})
        self.assertEqual((again.status, again.body), (304, b""))


# ---------------------------------------------------------------------------
class Crowd(ShopTest):
    """Many people ordering at the same instant must never sell stock that is not there."""

    @classmethod
    def setUpClass(cls):
        super(Crowd, cls).setUpClass()
        cls.owner = cls.shop.owner()
        cls.seller = cls.shop.seller()
        cls.buyers = [cls.shop.buyer() for _ in range(5)]

    def stock(self, pid):
        return [p for p in self.owner.get("/api/admin/products").json()["products"] if p["id"] == pid][0]["stock"]

    def stampede(self, pid, qty, people):
        results, lock = [], threading.Lock()
        gate = threading.Event()

        def go(index):
            gate.wait()
            reply = self.buyers[index % len(self.buyers)].post(
                "/api/orders", order_form([{"id": pid, "qty": qty}]))
            with lock:
                results.append(reply.status)

        threads = [threading.Thread(target=go, args=(i,)) for i in range(people)]
        for thread in threads:
            thread.start()
        gate.set()
        for thread in threads:
            thread.join(120)
        return results

    def test_single_units(self):
        pid = self.seller.post("/api/seller/products", product_form(stock=10)).json()["product"]["id"]
        results = self.stampede(pid, 1, 30)
        self.assertEqual((results.count(201), results.count(409)), (10, 20), results)
        self.assertEqual(self.stock(pid), 0)
        conn = self.shop.db()
        try:
            sold = conn.execute("SELECT COALESCE(SUM(quantity), 0) FROM order_items WHERE product_id = ?",
                                (pid,)).fetchone()[0]
        finally:
            conn.close()
        self.assertEqual(sold, 10)

    def test_bigger_orders(self):
        pid = self.seller.post("/api/seller/products", product_form(stock=20)).json()["product"]["id"]
        results = self.stampede(pid, 3, 25)
        self.assertEqual((results.count(201), results.count(409)), (6, 19), results)
        self.assertEqual(self.stock(pid), 2)

    def test_reading_while_others_are_ordering(self):
        pid = self.seller.post("/api/seller/products", product_form(stock=40)).json()["product"]["id"]
        failures = []

        def read():
            client = Client(self.shop.port)
            for _ in range(15):
                reply = client.get("/api/catalog")
                if reply.status != 200:
                    failures.append(reply.status)

        readers = [threading.Thread(target=read) for _ in range(6)]
        for thread in readers:
            thread.start()
        results = self.stampede(pid, 1, 20)
        for thread in readers:
            thread.join(120)
        self.assertEqual(failures, [])
        self.assertEqual(results.count(201), 20)
        self.assertEqual(self.stock(pid), 20)

    def test_a_cancel_and_a_status_change_cannot_both_win(self):
        pid = self.seller.post("/api/seller/products", product_form(stock=10)).json()["product"]["id"]
        order = self.buyers[0].post("/api/orders", order_form([{"id": pid, "qty": 4}])).json()["order"]
        results, gate = [], threading.Event()

        def cancel():
            gate.wait()
            results.append(("cancel", self.buyers[0].post("/api/orders/%d/cancel" % order["id"]).status))

        def confirm():
            gate.wait()
            results.append(("confirm", self.owner.post("/api/admin/orders/%d/status" % order["id"],
                                                         {"status": "confirmed"}).status))

        threads = [threading.Thread(target=cancel), threading.Thread(target=confirm)]
        for thread in threads:
            thread.start()
        gate.set()
        for thread in threads:
            thread.join(60)
        final = self.owner.get("/api/admin/orders/%d" % order["id"]).json()["order"]
        statuses = [event["status"] for event in final["events"]]
        # Whichever came first, the history must be a legal path and the stock must match it.
        self.assertIn(statuses, (["placed", "confirmed"], ["placed", "cancelled"],
                                 ["placed", "confirmed", "cancelled"]))
        self.assertEqual(self.stock(pid), 10 if final["status"] == "cancelled" else 6)


# ---------------------------------------------------------------------------
class ShopTypes(unittest.TestCase):
    def test_the_grocery_shop(self):
        shop = Shop("grocery", demo=True)
        self.addCleanup(shop.close)
        client = shop.client()
        config_ = client.get("/api/session").json()["config"]
        self.assertEqual((config_["site_name"], config_["profile"], config_["noun"]),
                         ("QuickMart", "grocery", "product"))
        self.assertEqual((config_["delivery_fee_paise"], config_["free_delivery_above_paise"]), (2500, 19900))
        self.assertIn("pack", config_["units"])
        self.assertNotIn("bag", config_["units"])
        catalog = client.get("/api/catalog").json()
        self.assertEqual([c["name"] for c in catalog["categories"]],
                         ["Dairy", "Fruits & Veg", "Snacks", "Beverages", "Bakery", "Instant Food", "Staples"])
        self.assertEqual(shop.owner().get("/api/admin/pricing").json()["global_margin_percent"], 20)
        self.assertEqual(keys_in(catalog) & {"seller_price_paise", "margin_percent", "profit_paise"}, set())

    def test_the_first_choice_sticks(self):
        shop = Shop("materials")
        self.addCleanup(shop.close)
        conn = shop.db()
        try:
            db.init_db(conn, "grocery")                              # asking again changes nothing
            self.assertEqual(settings.load(conn)["profile"], "materials")
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM categories").fetchone()[0], 10)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM users WHERE role = 'admin'").fetchone()[0], 1)
        finally:
            conn.close()

    def test_unknown_shop_types_fall_back_to_building_materials(self):
        self.assertEqual(profiles.get("nonsense")["key"], "materials")
        self.assertEqual(profiles.get(None)["key"], "materials")

    def test_a_newer_data_file_is_refused(self):
        shop = Shop()
        self.addCleanup(shop.close)
        conn = shop.db()
        try:
            conn.execute("PRAGMA user_version = 99")
            with self.assertRaises(RuntimeError):
                db.init_db(conn)
        finally:
            conn.execute("PRAGMA user_version = %d" % db.SCHEMA_VERSION)
            conn.close()

    def test_every_profile_is_complete(self):
        for key, profile in profiles.PROFILES.items():
            for field in ("site_name", "tagline", "delivery_promise", "board_title", "noun",
                          "search_placeholder", "delivery_fee_paise", "free_delivery_above_paise",
                          "global_margin_bp", "low_stock_threshold", "units", "categories"):
                self.assertIn(field, profile, "%s is missing %s" % (key, field))
            names = [name for name, _emoji, _hue in profile["categories"]]
            self.assertEqual(len(names), len(set(names)))
            self.assertTrue(all(0 <= hue <= 11 for _n, _e, hue in profile["categories"]))
            # The product lists in seed.py must only use this profile's categories and units.
            data = seed.PROFILE_DATA[key]
            for _seller, category, _name, _spec, unit, _price, _stock, _text, _margin in data["products"]:
                self.assertIn(category, names)
                self.assertIn(unit, profile["units"])


class DemoData(unittest.TestCase):
    def check(self, profile):
        shop = Shop(profile, demo=True)
        self.addCleanup(shop.close)
        conn = shop.db()
        self.addCleanup(conn.close)
        self.assertFalse(seed.add_demo_data(conn))                    # a second run adds nothing
        self.assertEqual(conn.execute("SELECT COUNT(*) FROM users WHERE role = 'admin'").fetchone()[0], 1)

        orders = conn.execute("SELECT * FROM orders").fetchall()
        self.assertGreater(len(orders), 15)
        statuses = {o["status"] for o in orders}
        self.assertTrue({"delivered", "placed"} <= statuses, statuses)
        for order in orders:
            items = conn.execute("SELECT * FROM order_items WHERE order_id = ?", (order["id"],)).fetchall()
            self.assertTrue(items)
            subtotal = sum(i["quantity"] * i["buyer_price_paise"] for i in items)
            self.assertEqual(order["subtotal_paise"], subtotal)
            self.assertEqual(order["total_paise"], subtotal + order["delivery_fee_paise"])
            for item in items:
                self.assertGreaterEqual(item["buyer_price_paise"], item["seller_price_paise"])
            events = conn.execute("SELECT status, created_at FROM order_events WHERE order_id = ? ORDER BY id",
                                  (order["id"],)).fetchall()
            self.assertEqual(events[0]["status"], "placed")
            self.assertEqual(events[-1]["status"], order["status"])
            stamps = [e["created_at"] for e in events]
            self.assertEqual(stamps, sorted(stamps))
            self.assertEqual(stamps[0], order["created_at"])
            self.assertLessEqual(order["created_at"], order["updated_at"])

        self.assertEqual(conn.execute("SELECT COUNT(*) FROM products WHERE stock < 0").fetchone()[0], 0)
        for row in conn.execute("SELECT seller_id, SUM(amount_paise) AS paid FROM payouts GROUP BY seller_id"):
            delivered = conn.execute(
                "SELECT COALESCE(SUM(oi.quantity * oi.seller_price_paise), 0) FROM order_items oi "
                "JOIN orders o ON o.id = oi.order_id WHERE o.status = 'delivered' AND oi.seller_id = ?",
                (row["seller_id"],)).fetchone()[0]
            self.assertLessEqual(row["paid"], delivered)

        for email in ("seller1@demo.local", "buyer@demo.local"):
            reset_throttles()
            self.assertEqual(shop.client().login(email, seed.DEMO_PASSWORD).status, 200, email)
        return shop

    def test_building_materials_demo(self):
        shop = self.check("materials")
        conn = shop.db()
        self.addCleanup(conn.close)
        low = conn.execute("SELECT COUNT(*) FROM products WHERE stock <= 5").fetchone()[0]
        self.assertGreaterEqual(low, 3)                              # the demo shows the stock warnings

    def test_grocery_demo(self):
        self.check("grocery")


# ---------------------------------------------------------------------------
class Housekeeping(unittest.TestCase):
    def project_files(self, *extensions):
        for folder, dirs, files in os.walk(ROOT):
            dirs[:] = [d for d in dirs if d not in ("__pycache__", "data", "backups", ".git", "node_modules")]
            for name in files:
                if name.endswith(extensions):
                    yield os.path.join(folder, name)

    def test_everything_runs_on_python_38(self):
        for path in self.project_files(".py"):
            with io.open(path, encoding="utf-8") as handle:
                ast.parse(handle.read(), filename=path, feature_version=(3, 8))

    def test_text_files_are_utf8_and_scripts_have_the_right_line_endings(self):
        for path in self.project_files(".py", ".js", ".css", ".html", ".md", ".txt", ".svg", ".json",
                                       ".sh", ".bat"):
            with open(path, "rb") as handle:
                raw = handle.read()
            raw.decode("utf-8")
            self.assertFalse(raw.startswith(b"\xef\xbb\xbf"), path + " has a byte-order mark")
            if path.endswith(".sh"):
                self.assertNotIn(b"\r", raw, path + " must use Unix line endings")
            if path.endswith(".bat"):
                self.assertNotIn(b"\n", raw.replace(b"\r\n", b""), path + " must use Windows line endings")

    def test_no_debugging_leftovers(self):
        for path in self.project_files(".py"):
            with io.open(path, encoding="utf-8") as handle:
                tree = ast.parse(handle.read(), filename=path)
            for node in ast.walk(tree):
                if isinstance(node, ast.Call) and getattr(node.func, "id", "") == "breakpoint":
                    self.fail("breakpoint() left in " + path)
                if isinstance(node, (ast.Import, ast.ImportFrom)):
                    names = [a.name for a in node.names] + [getattr(node, "module", None) or ""]
                    self.assertFalse({"pdb", "ipdb"} & set(names), "debugger imported in " + path)

    def test_the_startup_messages_are_plain_ascii(self):
        """A Windows console cannot print the rupee sign, so start-up text must avoid it."""
        for path in (os.path.join(ROOT, "app.py"), os.path.join(ROOT, "manage.py")):
            with io.open(path, encoding="utf-8") as handle:
                tree = ast.parse(handle.read())
            for node in ast.walk(tree):
                if (isinstance(node, ast.Call) and getattr(node.func, "id", "") in ("print", "input")
                        and node.args):
                    for part in ast.walk(node.args[0]):
                        if isinstance(part, ast.Constant) and isinstance(part.value, str):
                            part.value.encode("ascii")

    def test_args(self):
        import app
        args = app.parse_args(["--demo", "--profile", "grocery", "--port", "9100", "--open"])
        self.assertEqual((args.demo, args.profile, args.port, args.open), (True, "grocery", 9100, True))
        with mock.patch("sys.stderr", io.StringIO()):
            with self.assertRaises(SystemExit):
                app.parse_args(["--profile", "bogus"])

    def test_backup_and_info_commands(self):
        shop = Shop(demo=True)
        self.addCleanup(shop.close)
        owner_client = shop.owner()
        photo = shop.seller().request("POST", "/api/upload", raw=TINY_PNG, content_type="image/png").json()["url"]
        folder = tempfile.mkdtemp(prefix="mm-backup-")
        out = io.StringIO()
        with mock.patch.object(config, "BASE_DIR", folder), mock.patch("sys.stdout", out):
            self.assertEqual(manage.cmd_info(), 0)
            self.assertEqual(manage.cmd_backup(), 0)
        text = out.getvalue()
        self.assertIn("Sellers:", text)
        self.assertIn("Backup saved", text)
        backups = os.listdir(os.path.join(folder, "backups"))
        self.assertEqual(len(backups), 1)
        with zipfile.ZipFile(os.path.join(folder, "backups", backups[0])) as archive:
            names = archive.namelist()
            self.assertIn("store.db", names)
            self.assertIn("uploads/" + photo.rsplit("/", 1)[1], names)
            extracted = os.path.join(folder, "check.db")
            with open(extracted, "wb") as handle:
                handle.write(archive.read("store.db"))
        copy = sqlite3.connect(extracted)
        try:
            self.assertEqual(copy.execute("PRAGMA integrity_check").fetchone()[0], "ok")
            self.assertGreaterEqual(copy.execute("SELECT COUNT(*) FROM users").fetchone()[0], 7)
        finally:
            copy.close()
        del owner_client

    def test_commands_explain_a_missing_shop(self):
        out = io.StringIO()
        with mock.patch.object(config, "DATABASE_PATH", os.path.join(SCRATCH, "nothing-here.db")), \
                mock.patch("sys.stdout", out):
            self.assertEqual(manage.cmd_info(), 1)
            self.assertEqual(manage.cmd_backup(), 1)
        self.assertIn("python app.py", out.getvalue())

    def test_reset_asks_before_erasing(self):
        shop = Shop()
        self.addCleanup(shop.close)
        out = io.StringIO()
        with mock.patch("builtins.input", return_value="no"), mock.patch("sys.stdout", out):
            self.assertEqual(manage.cmd_reset(), 1)
        self.assertTrue(os.path.exists(config.DATABASE_PATH))
        self.assertIn("Nothing was changed", out.getvalue())


# ---------------------------------------------------------------------------
def free_port():
    probe = socket.socket()
    probe.bind(("127.0.0.1", 0))
    port = probe.getsockname()[1]
    probe.close()
    return port


class RealProgram(unittest.TestCase):
    """Start app.py exactly as a person would, on a Windows-style console."""

    def start(self, port, folder, *flags):
        env = dict(os.environ, MM_DATA_DIR=folder, MM_PORT=str(port), PYTHONIOENCODING="cp1252",
                   PYTHONUNBUFFERED="1")
        for name in ("MM_HOST", "MM_PROFILE", "MM_DATABASE", "MM_UPLOAD_DIR"):
            env.pop(name, None)
        return subprocess.Popen([sys.executable, os.path.join(ROOT, "app.py")] + list(flags),
                                cwd=folder, env=env, stdin=subprocess.DEVNULL,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE)

    def wait_for(self, port, process, seconds=20):
        import http.client
        deadline = time.time() + seconds
        while time.time() < deadline:
            if process.poll() is not None:
                return False
            try:
                connection = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
                connection.request("GET", "/api/health")
                if connection.getresponse().status == 200:
                    return True
            except OSError:
                time.sleep(0.2)
        return False

    def stop(self, process):
        if process.poll() is None:
            process.terminate()
        try:
            return process.communicate(timeout=10)
        except subprocess.TimeoutExpired:
            process.kill()
            return process.communicate()

    def test_start_with_sample_data(self):
        folder = tempfile.mkdtemp(prefix="mm-run-")
        port = free_port()
        process = self.start(port, folder, "--demo", "--profile", "grocery")
        try:
            self.assertTrue(self.wait_for(port, process), "the site did not start")
            client = Client(port)
            catalog = client.get("/api/catalog").json()
            self.assertEqual(len(catalog["categories"]), 7)
            self.assertGreater(len(catalog["products"]), 10)
            self.assertEqual(client.get("/api/session").json()["config"]["site_name"], "QuickMart")
        finally:
            out, err = self.stop(process)
        banner = out.decode("ascii")                                   # ASCII only, so any console copes
        self.assertIn("QuickMart is running", banner)
        self.assertIn("http://127.0.0.1:%d" % port, banner)
        self.assertIn("admin@materialmart.local", banner)
        self.assertIn("admin12345", banner)
        self.assertIn("seller1@demo.local", banner)
        self.assertNotIn("Traceback", err.decode("utf-8", "replace"))

    def test_a_busy_port_gets_a_friendly_message(self):
        folder = tempfile.mkdtemp(prefix="mm-run-")
        port = free_port()
        first = self.start(port, folder, "--no-demo")
        try:
            self.assertTrue(self.wait_for(port, first))
            second = self.start(port, tempfile.mkdtemp(prefix="mm-run2-"), "--no-demo")
            try:
                out, err = second.communicate(timeout=40)       # it must give up by itself
            except subprocess.TimeoutExpired:
                second.kill()
                second.communicate()
                self.fail("the second copy kept running although the port was busy")
            self.assertEqual(second.returncode, 1)
            self.assertIn("Could not start on port %d" % port, out.decode("ascii"))
            self.assertIn("--port", out.decode("ascii"))
            self.assertNotIn("Traceback", err.decode("utf-8", "replace"))
        finally:
            self.stop(first)

    def test_data_survives_a_restart(self):
        folder = tempfile.mkdtemp(prefix="mm-run-")
        port = free_port()
        first = self.start(port, folder, "--demo")
        try:
            self.assertTrue(self.wait_for(port, first))
            before = len(Client(port).get("/api/catalog").json()["products"])
        finally:
            self.stop(first)
        second = self.start(port, folder, "--demo")                     # asking again must not duplicate
        try:
            self.assertTrue(self.wait_for(port, second))
            after = len(Client(port).get("/api/catalog").json()["products"])
        finally:
            out, _err = self.stop(second)
        self.assertEqual(before, after)
        self.assertIn("Sample data skipped", out.decode("ascii"))


if __name__ == "__main__":
    unittest.main()
