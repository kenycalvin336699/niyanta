"""Ordering, stock, money, and the pages sellers and the owner use every day."""

import csv
import io
import unittest
from datetime import datetime, timedelta, timezone

from helpers import ShopTest, order_form, product_form
from mm import seed


def deliver(owner, order_id, note=""):
    for status in ("confirmed", "out_for_delivery", "delivered"):
        reply = owner.post("/api/admin/orders/%d/status" % order_id, {"status": status, "note": note})
        assert reply.status == 200, reply.text
    return reply.json()["order"]


class Base(ShopTest):
    @classmethod
    def setUpClass(cls):
        super(Base, cls).setUpClass()
        cls.owner = cls.shop.owner()
        cls.seller = cls.shop.seller(shop="Base Supplies")
        cls.buyer = cls.shop.buyer()

    # -- small helpers ---------------------------------------------------------
    def item(self, price_paise=10000, stock=100, seller=None, **extra):
        extra.setdefault("name", "Test Item")
        reply = (seller or self.seller).post(
            "/api/seller/products", product_form(price_paise=price_paise, stock=stock, **extra))
        self.assertReply(reply, 201)
        return reply.json()["product"]["id"]

    def admin_item(self, pid):
        for product in self.owner.get("/api/admin/products").json()["products"]:
            if product["id"] == pid:
                return product
        self.fail("item %d not found" % pid)

    def stock(self, pid):
        return self.admin_item(pid)["stock"]

    def shop_price(self, pid):
        for product in self.shop.client().get("/api/catalog").json()["products"]:
            if product["id"] == pid:
                return product["price_paise"]
        return None

    def place(self, items, buyer=None, **extra):
        return (buyer or self.buyer).post("/api/orders", order_form(items, **extra))

    def order_count(self):
        return self.owner.get("/api/admin/orders?limit=1").json()["total"]

    def set_global_margin(self, percent):
        reply = self.owner.put("/api/admin/pricing", {"global_margin_percent": percent})
        self.assertReply(reply, 200)


# ---------------------------------------------------------------------------
class Ordering(Base):
    def test_prices_and_totals_come_from_the_server(self):
        pid = self.item(price_paise=10000)                  # Rs 100 + 10% = Rs 110
        reply = self.place([{"id": pid, "qty": 3, "price_paise": 1, "price": 1}])
        order = self.assertReply(reply, 201).json()["order"]
        line = order["items"][0]
        self.assertEqual((line["price_paise"], line["quantity"], line["line_total_paise"]),
                         (11000, 3, 33000))
        self.assertEqual((order["subtotal_paise"], order["delivery_fee_paise"], order["total_paise"]),
                         (33000, 4000, 37000))
        self.assertEqual(order["status"], "placed")
        self.assertTrue(order["can_cancel"])
        self.assertEqual([e["status"] for e in order["events"]], ["placed"])
        self.assertEqual(self.stock(pid), 97)
        self.assertEqual(order["payment_method"], "Cash on delivery")

    def test_free_delivery_starts_at_the_limit(self):
        pid = self.item(price_paise=10000, stock=500)       # buyer price Rs 110
        below = self.place([{"id": pid, "qty": 45}]).json()["order"]       # Rs 4,950
        above = self.place([{"id": pid, "qty": 46}]).json()["order"]       # Rs 5,060
        self.assertEqual((below["subtotal_paise"], below["delivery_fee_paise"]), (495000, 4000))
        self.assertEqual((above["subtotal_paise"], above["delivery_fee_paise"]), (506000, 0))
        self.assertEqual(above["total_paise"], above["subtotal_paise"])

    def test_order_remembers_the_delivery_details(self):
        buyer = self.shop.buyer()
        pid = self.item()
        self.place([{"id": pid, "qty": 1}], buyer=buyer, phone="98765 11111",
                   address="12 Remembered Road, Vadodara 390002")
        user = buyer.get("/api/session").json()["user"]
        self.assertEqual(user["phone"], "98765 11111")
        self.assertEqual(user["address"], "12 Remembered Road, Vadodara 390002")

    def test_payment_choice_is_saved(self):
        pid = self.item()
        order = self.place([{"id": pid, "qty": 1}], payment_method="UPI on delivery").json()["order"]
        self.assertEqual(order["payment_method"], "UPI on delivery")

    def test_the_cart_must_make_sense(self):
        pid = self.item(stock=50)
        good = {"id": pid, "qty": 1}
        carts = [
            {}, {"items": []}, {"items": "x"}, {"items": None},
            {"items": [{"id": pid, "qty": 0}]}, {"items": [{"id": pid, "qty": -1}]},
            {"items": [{"id": pid, "qty": 1.5}]}, {"items": [{"id": pid, "qty": True}]},
            {"items": [{"id": pid, "qty": "abc"}]}, {"items": [{"id": pid, "qty": 10001}]},
            {"items": [{"id": 0, "qty": 1}]}, {"items": [{"id": "abc", "qty": 1}]},
            {"items": [5]}, {"items": [{"qty": 1}]}, {"items": [good] * 61},
        ]
        before = self.order_count()
        for cart in carts:
            body = order_form([])
            body.update(cart)
            self.assertReply(self.buyer.post("/api/orders", body), 400)
        self.assertEqual(self.order_count(), before)
        self.assertEqual(self.stock(pid), 50)

    def test_delivery_details_must_be_filled_in(self):
        pid = self.item()
        items = [{"id": pid, "qty": 1}]
        for change in ({"customer_name": "A"}, {"customer_name": ""}, {"phone": "abc"},
                       {"phone": ""}, {"address": "short"}, {"address": ""},
                       {"payment_method": "Bitcoin"}, {"note": "x" * 201}):
            self.assertReply(self.place(items, **change), 400)

    def test_numbers_typed_as_text_are_accepted(self):
        pid = self.item(stock=10)
        order = self.assertReply(self.place([{"id": str(pid), "qty": "2"}]), 201).json()["order"]
        self.assertEqual(order["items"][0]["quantity"], 2)

    def test_the_same_item_twice_is_added_up_for_the_stock_check(self):
        pid = self.item(stock=100)
        self.assertReply(self.place([{"id": pid, "qty": 60}, {"id": pid, "qty": 60}]), 409,
                         code="cart_changed")
        self.assertEqual(self.stock(pid), 100)
        reply = self.place([{"id": pid, "qty": 50}, {"id": pid, "qty": 50}])
        order = self.assertReply(reply, 201).json()["order"]
        self.assertEqual(len(order["items"]), 1)
        self.assertEqual(order["items"][0]["quantity"], 100)
        self.assertEqual(self.stock(pid), 0)

    def test_not_enough_stock_names_the_problem(self):
        short, empty = self.item(stock=5), self.item(stock=0)
        reply = self.place([{"id": short, "qty": 9}, {"id": empty, "qty": 1}])
        data = self.assertReply(reply, 409, code="cart_changed").json()
        problems = {p["id"]: p for p in data["problems"]}
        self.assertEqual(problems[short]["available_qty"], 5)
        self.assertIn("Only 5", problems[short]["message"])
        self.assertEqual(problems[empty]["available_qty"], 0)
        self.assertIn("out of stock", problems[empty]["message"])

    def test_unknown_items_are_reported(self):
        data = self.assertReply(self.place([{"id": 987654, "qty": 1}]), 409, code="cart_changed").json()
        self.assertEqual(data["problems"][0]["available_qty"], 0)

    def test_an_order_is_all_or_nothing(self):
        plenty, scarce = self.item(stock=10), self.item(stock=1)
        before = self.order_count()
        self.assertReply(self.place([{"id": plenty, "qty": 2}, {"id": scarce, "qty": 5}]), 409)
        self.assertEqual(self.stock(plenty), 10)
        self.assertEqual(self.stock(scarce), 1)
        self.assertEqual(self.order_count(), before)

    def test_hidden_items_cannot_be_ordered(self):
        pid = self.item(stock=10)
        self.assertReply(self.seller.patch("/api/seller/products/%d" % pid, {"is_active": False}), 200)
        self.assertIsNone(self.shop_price(pid))
        data = self.assertReply(self.place([{"id": pid, "qty": 1}]), 409, code="cart_changed").json()
        self.assertEqual(data["problems"][0]["available_qty"], 0)
        self.seller.patch("/api/seller/products/%d" % pid, {"is_active": True})
        self.assertReply(self.place([{"id": pid, "qty": 1}]), 201)

    def test_only_buyers_can_order(self):
        pid = self.item()
        for client in (self.seller, self.owner, self.shop.client()):
            self.assertIn(client.post("/api/orders", order_form([{"id": pid, "qty": 1}])).status, (401, 403))

    def test_buyer_cancel_rules(self):
        pid = self.item(stock=20)
        order = self.place([{"id": pid, "qty": 4}]).json()["order"]
        self.assertEqual(self.stock(pid), 16)
        cancelled = self.assertReply(self.buyer.post("/api/orders/%d/cancel" % order["id"]), 200).json()["order"]
        self.assertEqual(cancelled["status"], "cancelled")
        self.assertFalse(cancelled["can_cancel"])
        self.assertEqual([e["status"] for e in cancelled["events"]], ["placed", "cancelled"])
        self.assertEqual(self.stock(pid), 20)
        self.assertReply(self.buyer.post("/api/orders/%d/cancel" % order["id"]), 409, code="bad_status")
        self.assertEqual(self.stock(pid), 20)                      # not restocked twice

        second = self.place([{"id": pid, "qty": 4}]).json()["order"]
        self.owner.post("/api/admin/orders/%d/status" % second["id"], {"status": "confirmed"})
        self.assertReply(self.buyer.post("/api/orders/%d/cancel" % second["id"]), 409, code="bad_status")
        self.assertEqual(self.stock(pid), 16)

    def test_buyers_only_see_their_own_orders(self):
        pid = self.item()
        order = self.place([{"id": pid, "qty": 1}]).json()["order"]
        other = self.shop.buyer()
        self.assertReply(other.get("/api/orders/%d" % order["id"]), 404)
        self.assertReply(other.post("/api/orders/%d/cancel" % order["id"]), 404)
        self.assertNotIn(order["id"], [o["id"] for o in other.get("/api/orders").json()["orders"]])
        self.assertIn(order["id"], [o["id"] for o in self.buyer.get("/api/orders").json()["orders"]])
        self.assertReply(self.buyer.get("/api/orders/999999"), 404)

    def test_status_flow_and_timeline(self):
        pid = self.item()
        order = self.place([{"id": pid, "qty": 1}]).json()["order"]
        url = "/api/admin/orders/%d/status" % order["id"]
        self.assertReply(self.owner.post(url, {"status": "delivered"}), 409, code="bad_status")
        self.assertReply(self.owner.post(url, {"status": "shipped"}), 409, code="bad_status")
        self.assertReply(self.owner.post(url, {"status": ""}), 400)
        self.assertReply(self.owner.post(url, {"status": "placed"}), 409, code="bad_status")

        confirmed = self.owner.post(url, {"status": "confirmed", "note": "Packed at the yard"}).json()["order"]
        self.assertEqual(confirmed["next_statuses"], ["out_for_delivery", "cancelled"])
        self.assertEqual(confirmed["events"][-1]["note"], "Packed at the yard")
        mine = self.buyer.get("/api/orders/%d" % order["id"]).json()["order"]
        self.assertFalse(mine["can_cancel"])
        self.assertReply(self.owner.post(url, {"status": "out_for_delivery"}), 200)
        final = self.owner.post(url, {"status": "delivered"}).json()["order"]
        self.assertEqual(final["next_statuses"], [])
        self.assertEqual([e["status"] for e in final["events"]],
                         ["placed", "confirmed", "out_for_delivery", "delivered"])
        for status in ("cancelled", "confirmed"):
            self.assertReply(self.owner.post(url, {"status": status}), 409, code="bad_status")
        self.assertReply(self.owner.post("/api/admin/orders/999999/status", {"status": "confirmed"}), 404)

    def test_owner_cancelling_puts_the_stock_back(self):
        for stop_after in ("placed", "confirmed", "out_for_delivery"):
            pid = self.item(stock=30)
            order = self.place([{"id": pid, "qty": 5}]).json()["order"]
            url = "/api/admin/orders/%d/status" % order["id"]
            if stop_after != "placed":
                self.owner.post(url, {"status": "confirmed"})
            if stop_after == "out_for_delivery":
                self.owner.post(url, {"status": "out_for_delivery"})
            self.assertEqual(self.stock(pid), 25)
            self.assertReply(self.owner.post(url, {"status": "cancelled", "note": "Customer unreachable"}), 200)
            self.assertEqual(self.stock(pid), 30, stop_after)

    def test_delivered_orders_keep_their_stock_taken(self):
        pid = self.item(stock=30)
        order = self.place([{"id": pid, "qty": 5}]).json()["order"]
        deliver(self.owner, order["id"])
        self.assertEqual(self.stock(pid), 25)

    def test_prices_are_frozen_in_the_order(self):
        pid = self.item(price_paise=10000)
        order = self.place([{"id": pid, "qty": 2}]).json()["order"]
        self.assertEqual(order["total_paise"], 26000)             # 2 x Rs 110 + Rs 40 delivery
        self.addCleanup(self.set_global_margin, 10)
        self.set_global_margin(25)
        self.assertEqual(self.shop_price(pid), 12500)
        again = self.buyer.get("/api/orders/%d" % order["id"]).json()["order"]
        self.assertEqual((again["items"][0]["price_paise"], again["total_paise"]), (11000, 26000))
        admin = self.owner.get("/api/admin/orders/%d" % order["id"]).json()["order"]
        self.assertEqual(admin["margin_paise"], 2000)             # profit at the time: 2 x Rs 10
        self.assertEqual(admin["items"][0]["seller_price_paise"], 10000)

    def test_a_deleted_or_renamed_item_does_not_change_old_orders(self):
        pid = self.item(name="Original Name", price_paise=10000)
        order = self.place([{"id": pid, "qty": 1}]).json()["order"]
        self.seller.put("/api/seller/products/%d" % pid, product_form(
            name="Brand New Name", price_paise=50000, stock=10))
        again = self.buyer.get("/api/orders/%d" % order["id"]).json()["order"]
        self.assertEqual(again["items"][0]["name"], "Original Name")
        self.assertEqual(again["items"][0]["price_paise"], 11000)

    def test_owner_order_list_filters(self):
        pid = self.item(stock=50)
        buyer = self.shop.buyer(name="Zebra Finder")
        order = self.place([{"id": pid, "qty": 1}], buyer=buyer, customer_name="Zebra Finder",
                           phone="91234 56789").json()["order"]
        listing = lambda query: self.owner.get("/api/admin/orders?" + query).json()
        self.assertIn(order["id"], [o["id"] for o in listing("q=zebra")["orders"]])
        self.assertIn(order["id"], [o["id"] for o in listing("q=91234")["orders"]])
        self.assertIn(order["id"], [o["id"] for o in listing("q=%%23%d" % order["id"])["orders"]])
        self.assertEqual(listing("q=%25")["orders"], [])           # a literal percent sign
        self.assertEqual(listing("q=_")["orders"], [])
        placed = listing("status=placed")
        self.assertTrue(all(o["status"] == "placed" for o in placed["orders"]))
        self.assertEqual(placed["total"], placed["counts"]["placed"])
        self.assertEqual(listing("status=nonsense")["total"], listing("")["total"])
        page = listing("limit=2&offset=1")
        self.assertEqual(len(page["orders"]), 2)
        self.assertGreater(page["total"], 2)

    def test_the_csv_is_safe_to_open_in_a_spreadsheet(self):
        pid = self.item()
        order = self.place([{"id": pid, "qty": 1}], customer_name='=HYPERLINK("http://evil.example","x")',
                           address="@SUM(1+1) Road, Vadodara 390001", note="-2+3",
                           phone="+91 98765 43210").json()["order"]
        reply = self.owner.get("/api/admin/orders.csv")
        self.assertReply(reply, 200)
        self.assertEqual(reply.header("Content-Type"), "text/csv; charset=utf-8")
        self.assertRegex(reply.header("Content-Disposition"),
                         r'^attachment; filename="orders-\d{4}-\d{2}-\d{2}\.csv"$')
        text = reply.text
        self.assertTrue(text.startswith("﻿"))
        rows = list(csv.reader(io.StringIO(text.lstrip("﻿"))))
        self.assertEqual(rows[0][:4], ["Order", "Placed (UTC)", "Status", "Customer"])
        row = [r for r in rows[1:] if r[0] == str(order["id"])][0]
        self.assertTrue(row[3].startswith("'="))
        self.assertTrue(row[4].startswith("'+"))
        self.assertTrue(row[5].startswith("'@"))
        self.assertTrue(row[12].startswith("'-"))
        self.assertEqual(row[7], "110.00")
        self.assertEqual(row[9], "150.00")
        for other in rows[1:]:
            for cell in other:
                self.assertNotRegex(cell, r"^[=+\-@]")             # no cell can start a formula
        filtered = self.owner.get("/api/admin/orders.csv?status=cancelled").text
        self.assertNotIn("HYPERLINK", filtered)

    def test_two_orders_for_the_last_unit_only_one_wins(self):
        pid = self.item(stock=1)
        first = self.place([{"id": pid, "qty": 1}])
        second = self.place([{"id": pid, "qty": 1}], buyer=self.shop.buyer())
        self.assertEqual(sorted([first.status, second.status]), [201, 409])
        self.assertEqual(self.stock(pid), 0)


# ---------------------------------------------------------------------------
class Money(Base):
    """What sellers earn and what the owner has paid out."""

    def delivered_sale(self, seller, price_paise=20000, qty=3):
        pid = self.item(price_paise=price_paise, stock=100, seller=seller)
        order = self.place([{"id": pid, "qty": qty}]).json()["order"]
        deliver(self.owner, order["id"])
        return order["id"]

    def test_earnings_follow_delivery(self):
        seller = self.shop.seller(shop="Earner")
        empty = seller.get("/api/seller/earnings").json()
        self.assertEqual((empty["earned_paise"], empty["due_paise"], empty["payouts"]), (0, 0, []))

        pid = self.item(price_paise=20000, stock=50, seller=seller)
        order = self.place([{"id": pid, "qty": 3}]).json()["order"]
        first = seller.get("/api/seller/earnings").json()
        self.assertEqual((first["earned_paise"], first["delivered_paise"], first["pending_paise"],
                          first["due_paise"], first["open_orders"], first["items_sold"]),
                         (60000, 0, 60000, 0, 1, 3))

        deliver(self.owner, order["id"])
        done = seller.get("/api/seller/earnings").json()
        self.assertEqual((done["earned_paise"], done["delivered_paise"], done["pending_paise"],
                          done["due_paise"], done["open_orders"]), (60000, 60000, 0, 60000, 0))

        cancelled = self.place([{"id": pid, "qty": 2}]).json()["order"]
        self.buyer.post("/api/orders/%d/cancel" % cancelled["id"])
        after = seller.get("/api/seller/earnings").json()
        self.assertEqual((after["earned_paise"], after["items_sold"]), (60000, 3))

        lines = seller.get("/api/seller/orders").json()
        self.assertEqual(lines["total"], 2)
        self.assertEqual({l["status"] for l in lines["lines"]}, {"delivered", "cancelled"})
        delivered_line = [l for l in lines["lines"] if l["status"] == "delivered"][0]
        self.assertEqual((delivered_line["price_paise"], delivered_line["earn_paise"]), (20000, 60000))

    def test_the_sellers_price_is_what_counts_not_the_margin(self):
        seller = self.shop.seller(shop="Margin Blind")
        self.delivered_sale(seller, price_paise=20000, qty=1)
        self.addCleanup(self.set_global_margin, 10)
        self.set_global_margin(50)
        self.delivered_sale(seller, price_paise=20000, qty=1)
        self.assertEqual(seller.get("/api/seller/earnings").json()["delivered_paise"], 40000)

    def test_payouts(self):
        seller = self.shop.seller(shop="Paid Supplies")
        self.delivered_sale(seller)
        sid = self.owner.get("/api/admin/users?q=" + seller.email).json()["users"][0]["id"]
        pay = lambda amount, **extra: self.owner.post(
            "/api/admin/payouts", dict({"seller_id": sid, "amount_paise": amount}, **extra))

        self.assertReply(pay(70000), 400, contains="more than")
        for bad in (0, -5, "abc", 1.5):
            self.assertReply(pay(bad), 400)
        self.assertReply(self.owner.post("/api/admin/payouts", {"amount_paise": 100}), 400)
        self.assertReply(self.owner.post("/api/admin/payouts", {"seller_id": 1, "amount_paise": 100}), 400,
                         contains="choose a seller")                      # 1 is the owner
        self.assertReply(self.owner.post("/api/admin/payouts", {"seller_id": 99999, "amount_paise": 100}), 400)

        first = self.assertReply(pay(25000, note="UPI transfer"), 201).json()["totals"]
        self.assertEqual((first["paid_paise"], first["due_paise"]), (25000, 35000))
        second = self.assertReply(pay(35000), 201).json()["totals"]
        self.assertEqual((second["paid_paise"], second["due_paise"]), (60000, 0))
        self.assertReply(pay(1), 400)                                      # nothing is due any more

        mine = seller.get("/api/seller/earnings").json()
        self.assertEqual([p["amount_paise"] for p in mine["payouts"]], [35000, 25000])
        self.assertEqual(mine["payouts"][1]["note"], "UPI transfer")
        listed = self.owner.get("/api/admin/payouts?seller_id=%d" % sid).json()["payouts"]
        self.assertEqual(len(listed), 2)
        row = [s for s in self.owner.get("/api/admin/sellers").json()["sellers"] if s["id"] == sid][0]
        self.assertEqual((row["paid_paise"], row["due_paise"]), (60000, 0))
        self.assertIsNotNone(row["last_paid_at"])

    def test_due_money_cannot_go_negative_or_be_paid_before_delivery(self):
        seller = self.shop.seller(shop="Not Yet")
        pid = self.item(price_paise=20000, stock=10, seller=seller)
        self.place([{"id": pid, "qty": 1}])                                # placed, not delivered
        sid = self.owner.get("/api/admin/users?q=" + seller.email).json()["users"][0]["id"]
        self.assertReply(self.owner.post("/api/admin/payouts", {"seller_id": sid, "amount_paise": 100}),
                         400, contains="more than")
        self.assertEqual(seller.get("/api/seller/earnings").json()["due_paise"], 0)


# ---------------------------------------------------------------------------
class SellerItems(Base):
    def test_the_form_is_checked(self):
        cases = [
            ({"unit": "gallon"}, "unit"), ({"price_paise": 0}, "Price"),
            ({"price_paise": "abc"}, "Price"), ({"price_paise": 1.5}, "whole number"),
            ({"price_paise": 10 ** 10}, "Price"), ({"stock": -1}, "Stock"),
            ({"stock": 1000001}, "Stock"), ({"category_id": 9999}, "category"),
            ({"category_id": "x"}, "Category"), ({"name": "A"}, "Name"), ({"name": ""}, "Name"),
            ({"spec": "x" * 61}, "Size or grade"), ({"description": "x" * 501}, "Description"),
            ({"image_url": "javascript:alert(1)"}, "https://"),
            ({"image_url": "http://insecure.example/a.jpg"}, "https://"),
            ({"image_url": "//evil.example/a.jpg"}, "https://"),
            ({"image_url": "/uploads/../../etc/passwd"}, "https://"),
            ({"image_url": 'https://x.example/a.jpg" onerror="x'}, "https://"),
            ({"is_active": "yes"}, "true or false"),
        ]
        for change, fragment in cases:
            reply = self.seller.post("/api/seller/products", product_form(**change))
            self.assertReply(reply, 400, contains=fragment)

    def test_good_photo_links_are_accepted(self):
        for url in ("https://images.example.com/cement.jpg", "/uploads/" + "ab" * 16 + ".png", ""):
            self.assertReply(self.seller.post("/api/seller/products", product_form(image_url=url)), 201)

    def test_sellers_cannot_set_margins_or_owners(self):
        other = self.shop.seller(shop="Somebody Else")
        other_id = self.owner.get("/api/admin/users?q=" + other.email).json()["users"][0]["id"]
        reply = self.seller.post("/api/seller/products", product_form(
            name="Sneaky", margin_percent=90, margin_override_bp=9000, seller_id=other_id,
            seller_price_paise=1))
        pid = self.assertReply(reply, 201).json()["product"]["id"]
        admin = self.admin_item(pid)
        self.assertEqual(admin["margin_source"], "global")
        self.assertEqual(admin["seller_shop"], "Base Supplies")
        self.assertEqual(admin["seller_price_paise"], 10000)

    def test_edit_and_quick_changes(self):
        pid = self.item(price_paise=10000, stock=10)
        edited = self.seller.put("/api/seller/products/%d" % pid, product_form(
            name="Renamed", price_paise=20000, stock=7, spec="50 kg", description="Better text"))
        product = self.assertReply(edited, 200).json()["product"]
        self.assertEqual((product["name"], product["price_paise"], product["stock"]), ("Renamed", 20000, 7))
        self.assertEqual(self.shop_price(pid), 22000)              # buyers pay the new price + 10%

        self.assertReply(self.seller.patch("/api/seller/products/%d" % pid, {"stock": "12"}), 200)
        self.assertEqual(self.stock(pid), 12)
        hidden = self.seller.patch("/api/seller/products/%d" % pid, {"is_active": False}).json()["product"]
        self.assertFalse(hidden["is_active"])
        self.assertReply(self.seller.patch("/api/seller/products/%d" % pid, {}), 400)
        self.assertReply(self.seller.patch("/api/seller/products/%d" % pid, {"stock": -1}), 400)
        self.assertReply(self.seller.patch("/api/seller/products/%d" % pid, {"is_active": "no"}), 400)

    def test_an_edit_does_not_remove_the_owners_margin(self):
        pid = self.item(price_paise=10000)
        self.owner.patch("/api/admin/products/%d" % pid, {"margin_percent": 30})
        self.seller.put("/api/seller/products/%d" % pid, product_form(price_paise=10000, name="Edited"))
        self.assertEqual(self.admin_item(pid)["margin_override_percent"], 30)
        self.assertEqual(self.shop_price(pid), 13000)

    def test_sellers_cannot_touch_each_others_items(self):
        pid = self.item()
        other = self.shop.seller(shop="Neighbour")
        self.assertReply(other.put("/api/seller/products/%d" % pid, product_form()), 404)
        self.assertReply(other.patch("/api/seller/products/%d" % pid, {"stock": 0}), 404)
        self.assertReply(other.delete("/api/seller/products/%d" % pid), 404)
        self.assertNotIn(pid, [p["id"] for p in other.get("/api/seller/products").json()["products"]])

    def test_delete_rules(self):
        fresh = self.item()
        self.assertReply(self.seller.delete("/api/seller/products/%d" % fresh), 200)
        self.assertReply(self.seller.delete("/api/seller/products/%d" % fresh), 404)
        ordered = self.item()
        self.place([{"id": ordered, "qty": 1}])
        self.assertReply(self.seller.delete("/api/seller/products/%d" % ordered), 409, code="has_orders")
        self.assertReply(self.seller.patch("/api/seller/products/%d" % ordered, {"is_active": False}), 200)

    def test_summary_flags_low_and_missing_stock(self):
        seller = self.shop.seller(shop="Stock Watch")
        low = self.item(stock=3, seller=seller, name="Nearly Gone")
        out = self.item(stock=0, seller=seller, name="All Gone")
        fine = self.item(stock=50, seller=seller, name="Plenty")
        hidden = self.item(stock=1, seller=seller, name="Hidden Low")
        seller.patch("/api/seller/products/%d" % hidden, {"is_active": False})
        summary = seller.get("/api/seller/summary").json()
        self.assertEqual((summary["products"], summary["live"]), (4, 3))
        self.assertEqual([p["id"] for p in summary["low_stock"]], [low])
        self.assertEqual([p["id"] for p in summary["out_of_stock"]], [out])
        self.assertNotIn(fine, [p["id"] for p in summary["low_stock"]])

    def test_odd_text_is_stored_as_plain_text(self):
        nasty = '<img src=x onerror=alert(1)> & "quotes"'
        pid = self.item(name=nasty)
        listed = [p for p in self.shop.client().get("/api/catalog").json()["products"] if p["id"] == pid][0]
        self.assertEqual(listed["name"], nasty)                    # the website escapes it when drawing


# ---------------------------------------------------------------------------
class OwnerPricing(Base):
    def setUp(self):
        super(OwnerPricing, self).setUp()
        self.addCleanup(self.reset_pricing)

    def reset_pricing(self):
        categories = {str(c["id"]): "" for c in self.owner.get("/api/admin/pricing").json()["categories"]}
        self.owner.put("/api/admin/pricing", {"global_margin_percent": 10, "categories": categories})
        settings = self.owner.get("/api/admin/settings").json()["settings"]
        settings["round_up"] = True
        self.owner.put("/api/admin/settings", settings)

    def test_global_margin_moves_every_price(self):
        pid = self.item(price_paise=10000)
        self.assertEqual(self.shop_price(pid), 11000)
        self.set_global_margin(25)
        self.assertEqual(self.shop_price(pid), 12500)
        self.set_global_margin(12.5)
        self.assertEqual(self.shop_price(pid), 11300)              # Rs 112.50 rounds up to Rs 113
        self.set_global_margin("0")
        self.assertEqual(self.shop_price(pid), 10000)

    def test_rounding_can_be_switched_off(self):
        pid = self.item(price_paise=10000)
        self.set_global_margin(12.5)
        settings = self.owner.get("/api/admin/settings").json()["settings"]
        settings["round_up"] = False
        self.assertReply(self.owner.put("/api/admin/settings", settings), 200)
        self.assertEqual(self.shop_price(pid), 11250)

    def test_category_beats_global_and_product_beats_category(self):
        pid = self.item(price_paise=10000)
        category = self.admin_item(pid)["category_id"]
        reply = self.owner.put("/api/admin/pricing", {
            "global_margin_percent": 10, "categories": {str(category): 20}})
        self.assertReply(reply, 200)
        self.assertEqual(self.shop_price(pid), 12000)
        self.assertEqual(self.admin_item(pid)["margin_source"], "category")

        self.assertReply(self.owner.patch("/api/admin/products/%d" % pid, {"margin_percent": 5}), 200)
        product = self.admin_item(pid)
        self.assertEqual((product["margin_source"], product["margin_override_percent"]), ("product", 5))
        self.assertEqual(self.shop_price(pid), 10500)

        self.owner.patch("/api/admin/products/%d" % pid, {"margin_percent": ""})
        self.assertEqual(self.admin_item(pid)["margin_source"], "category")
        self.owner.put("/api/admin/pricing", {"global_margin_percent": 10, "categories": {str(category): ""}})
        self.assertEqual(self.admin_item(pid)["margin_source"], "global")
        self.assertEqual(self.shop_price(pid), 11000)

    def test_zero_is_a_real_margin(self):
        pid = self.item(price_paise=10000)
        self.owner.patch("/api/admin/products/%d" % pid, {"margin_percent": 0})
        product = self.admin_item(pid)
        self.assertEqual((product["margin_source"], product["margin_override_percent"]), ("product", 0))
        self.assertEqual(self.shop_price(pid), 10000)
        self.assertEqual(product["profit_paise"], 0)

    def test_bad_margins_are_refused(self):
        pid = self.item()
        for bad in (-1, 200.5, 201, "abc", "NaN", "Infinity", None, True, ""):
            self.assertReply(self.owner.put("/api/admin/pricing", {"global_margin_percent": bad}), 400)
        for bad in (-1, 201, "abc", "NaN", True):
            self.assertReply(self.owner.patch("/api/admin/products/%d" % pid, {"margin_percent": bad}), 400)
        self.assertReply(self.owner.put("/api/admin/pricing", {
            "global_margin_percent": 10, "categories": {"9999": 5}}), 400)
        self.assertReply(self.owner.put("/api/admin/pricing", {
            "global_margin_percent": 10, "categories": "x"}), 400)
        self.assertReply(self.owner.put("/api/admin/pricing", {
            "global_margin_percent": 10, "categories": {"1": "abc"}}), 400, contains="Cement")

    def test_a_refused_pricing_save_changes_nothing(self):
        self.set_global_margin(10)
        reply = self.owner.put("/api/admin/pricing", {
            "global_margin_percent": 30, "categories": {"1": 15, "2": "bad"}})
        self.assertReply(reply, 400)
        data = self.owner.get("/api/admin/pricing").json()
        self.assertEqual(data["global_margin_percent"], 10)
        self.assertIsNone([c for c in data["categories"] if c["id"] == 1][0]["margin_percent"])

    def test_percentages_come_back_as_plain_numbers(self):
        self.set_global_margin(10)
        data = self.owner.get("/api/admin/pricing").json()
        self.assertEqual(data["global_margin_percent"], 10)
        self.assertIsInstance(data["global_margin_percent"], int)
        self.set_global_margin(12.5)
        self.assertEqual(self.owner.get("/api/admin/pricing").json()["global_margin_percent"], 12.5)

    def test_owner_lists_items_for_a_seller_or_for_himself(self):
        seller = self.shop.seller(shop="Listed By Owner")
        sid = self.owner.get("/api/admin/users?q=" + seller.email).json()["users"][0]["id"]
        form = product_form(name="Owner Made", price_paise=20000, seller_price_paise=20000,
                            margin_percent=15)
        reply = self.owner.post("/api/admin/products", dict(form, seller_id=sid))
        made = self.assertReply(reply, 201).json()["product"]
        self.assertEqual((made["seller_shop"], made["margin_source"], made["buyer_price_paise"]),
                         ("Listed By Owner", "product", 23000))
        self.assertIn(made["id"], [p["id"] for p in seller.get("/api/seller/products").json()["products"]])

        mine = self.assertReply(self.owner.post("/api/admin/products", dict(form, seller_id=1)), 201).json()["product"]
        self.assertTrue(mine["seller_is_owner"])
        self.assertReply(self.owner.post("/api/admin/products", form), 400)             # no seller
        buyer_id = self.owner.get("/api/admin/users?q=" + self.buyer.email).json()["users"][0]["id"]
        self.assertReply(self.owner.post("/api/admin/products", dict(form, seller_id=buyer_id)), 400,
                         contains="choose a seller")

        edited = self.owner.put("/api/admin/products/%d" % made["id"], dict(
            form, name="Edited By Owner", margin_percent=""))
        self.assertEqual(self.assertReply(edited, 200).json()["product"]["margin_source"], "global")
        self.assertReply(self.owner.delete("/api/admin/products/%d" % mine["id"]), 200)

    def test_owner_cannot_list_for_a_blocked_seller(self):
        seller = self.shop.seller(shop="Blocked Lister")
        sid = self.owner.get("/api/admin/users?q=" + seller.email).json()["users"][0]["id"]
        self.owner.patch("/api/admin/users/%d" % sid, {"is_active": False})
        reply = self.owner.post("/api/admin/products", dict(product_form(seller_price_paise=100), seller_id=sid))
        self.assertReply(reply, 400, contains="blocked")


# ---------------------------------------------------------------------------
class OwnerSettings(Base):
    def current(self):
        return self.owner.get("/api/admin/settings").json()["settings"]

    def setUp(self):
        super(OwnerSettings, self).setUp()
        original = self.current()
        self.addCleanup(lambda: self.owner.put("/api/admin/settings", original))

    def test_changes_show_up_on_the_website_and_in_new_orders(self):
        pid = self.item(price_paise=10000, stock=500)
        settings = self.current()
        settings.update(site_name="Brick House", tagline="Bricks, fast", delivery_fee_paise=5000,
                        free_delivery_above_paise=100000, low_stock_threshold=2)
        self.assertReply(self.owner.put("/api/admin/settings", settings), 200)
        config = self.shop.client().get("/api/session").json()["config"]
        self.assertEqual((config["site_name"], config["tagline"], config["delivery_fee_paise"],
                          config["free_delivery_above_paise"]), ("Brick House", "Bricks, fast", 5000, 100000))
        small = self.place([{"id": pid, "qty": 1}]).json()["order"]
        big = self.place([{"id": pid, "qty": 10}]).json()["order"]            # Rs 1,100
        self.assertEqual(small["delivery_fee_paise"], 5000)
        self.assertEqual(big["delivery_fee_paise"], 0)

        settings["free_delivery_above_paise"] = 0                              # no free-delivery offer
        self.owner.put("/api/admin/settings", settings)
        self.assertEqual(self.place([{"id": pid, "qty": 10}]).json()["order"]["delivery_fee_paise"], 5000)
        settings["delivery_fee_paise"] = 0                                     # delivery always free
        self.owner.put("/api/admin/settings", settings)
        self.assertEqual(self.place([{"id": pid, "qty": 1}]).json()["order"]["delivery_fee_paise"], 0)

    def test_the_settings_form_is_checked(self):
        before = self.current()
        for change in ({"site_name": ""}, {"site_name": "x" * 41}, {"board_title": ""},
                       {"delivery_fee_paise": -1}, {"delivery_fee_paise": "abc"},
                       {"free_delivery_above_paise": -1}, {"low_stock_threshold": -1},
                       {"round_up": "maybe"}, {"tagline": "x" * 81}):
            reply = self.owner.put("/api/admin/settings", dict(before, **change))
            self.assertReply(reply, 400)
        self.assertEqual(self.current(), before)

    def test_only_the_owner_changes_settings(self):
        for client in (self.buyer, self.seller):
            self.assertReply(client.put("/api/admin/settings", self.current()), 403)
            self.assertReply(client.get("/api/admin/settings"), 403)

    def test_the_kind_of_shop_cannot_be_changed_from_the_website(self):
        settings = dict(self.current(), profile="grocery")
        self.owner.put("/api/admin/settings", settings)
        self.assertEqual(self.shop.client().get("/api/session").json()["config"]["profile"], "materials")


# ---------------------------------------------------------------------------
class OwnerCategories(Base):
    def test_create_rename_delete(self):
        create = lambda **body: self.owner.post("/api/admin/categories", body)
        data = self.assertReply(create(name="Glass & Glazing", emoji="\U0001FA9F"), 201).json()
        added = [c for c in data["categories"] if c["name"] == "Glass & Glazing"][0]
        self.assertEqual(added["emoji"], "\U0001FA9F")
        self.assertEqual(added["products"], 0)
        self.assertIn(added["id"], [c["id"] for c in self.shop.client().get("/api/catalog").json()["categories"]])

        self.assertReply(create(name="glass & glazing"), 409)                 # same name, any case
        self.assertReply(create(name=""), 400)
        self.assertReply(create(name="x" * 41), 400)
        plain = [c for c in self.assertReply(create(name="Plain"), 201).json()["categories"]
                 if c["name"] == "Plain"][0]
        self.assertEqual(plain["emoji"], "\U0001F4E6")                        # the default box icon

        url = "/api/admin/categories/%d" % added["id"]
        self.assertReply(self.owner.patch(url, {"name": "Plain"}), 409)
        self.assertReply(self.owner.patch(url, {"name": "Glass"}), 200)
        self.assertReply(self.owner.patch("/api/admin/categories/99999", {"name": "Nope"}), 404)

        self.assertReply(self.owner.delete(url), 200)
        self.assertReply(self.owner.delete(url), 404)

    def test_a_category_with_items_cannot_be_deleted(self):
        pid = self.item()
        category = self.admin_item(pid)["category_id"]
        reply = self.owner.delete("/api/admin/categories/%d" % category)
        self.assertReply(reply, 409, contains="still has")

    def test_only_the_owner_manages_categories(self):
        self.assertReply(self.seller.post("/api/admin/categories", {"name": "Mine"}), 403)
        self.assertReply(self.buyer.delete("/api/admin/categories/1"), 403)


# ---------------------------------------------------------------------------
class OwnerPeople(Base):
    def find(self, email):
        return self.owner.get("/api/admin/users?q=" + email).json()["users"][0]

    def test_listing_and_searching(self):
        buyer = self.shop.buyer(name="Searchable Person")
        everyone = self.owner.get("/api/admin/users").json()["users"]
        self.assertTrue({"buyer", "seller", "admin"} <= {u["role"] for u in everyone})
        self.assertTrue(all("password_hash" not in u for u in everyone))
        sellers = self.owner.get("/api/admin/users?role=seller").json()["users"]
        self.assertTrue(sellers and all(u["role"] == "seller" for u in sellers))
        self.assertEqual(self.find("searchable")["email"], buyer.email)
        self.assertEqual(self.owner.get("/api/admin/users?q=%25").json()["users"], [])

    def test_blocking_and_unblocking(self):
        buyer = self.shop.buyer()
        person = self.find(buyer.email)
        url = "/api/admin/users/%d" % person["id"]
        self.assertFalse(self.owner.patch(url, {"is_active": False}).json()["user"]["is_active"])
        self.assertReply(buyer.get("/api/orders"), 401)
        self.assertTrue(self.owner.patch(url, {"is_active": True}).json()["user"]["is_active"])
        for bad in ({}, {"is_active": "maybe"}):
            self.assertReply(self.owner.patch(url, bad), 400)
        self.assertReply(self.owner.patch("/api/admin/users/99999", {"is_active": False}), 404)

    def test_the_owner_account_cannot_be_changed_here(self):
        self.assertReply(self.owner.patch("/api/admin/users/1", {"is_active": False}), 400)
        self.assertReply(self.owner.post("/api/admin/users/1/reset-password"), 400)
        self.assertEqual(self.owner.get("/api/admin/summary").status, 200)

    def test_temporary_passwords(self):
        buyer = self.shop.buyer()
        person = self.find(buyer.email)
        reply = self.owner.post("/api/admin/users/%d/reset-password" % person["id"])
        temporary = self.assertReply(reply, 200).json()["temp_password"]
        self.assertRegex(temporary, r"^[a-z]+-[a-z]+-\d{4}$")
        self.assertReply(buyer.get("/api/orders"), 401)                 # signed out everywhere
        self.assertReply(self.shop.client().login(buyer.email, "correct-horse-9"), 400)

        again = self.shop.client()
        self.assertReply(again.login(buyer.email, temporary), 200)
        self.assertTrue(again.user["must_change_password"])
        pid = self.item()
        self.assertReply(again.post("/api/orders", order_form([{"id": pid, "qty": 1}])), 403,
                         code="password_change_required")
        self.assertReply(again.post("/api/account/password",
                                    {"current": temporary, "new": "my-own-secret-1"}), 200)
        self.assertFalse(again.get("/api/session").json()["user"]["must_change_password"])
        self.assertReply(again.post("/api/orders", order_form([{"id": pid, "qty": 1}])), 201)

    def test_the_sellers_list_shows_what_each_is_owed(self):
        data = self.owner.get("/api/admin/sellers").json()["sellers"]
        self.assertTrue(data)
        for seller in data:
            for key in ("due_paise", "paid_paise", "delivered_paise", "pending_paise", "shop_name"):
                self.assertIn(key, seller)
        dues = [s["due_paise"] for s in data]
        self.assertEqual(dues, sorted(dues, reverse=True))


# ---------------------------------------------------------------------------
class OwnerDashboard(ShopTest):
    DEMO = True

    @classmethod
    def setUpClass(cls):
        super(OwnerDashboard, cls).setUpClass()
        cls.owner = cls.shop.owner()

    def test_summary_matches_the_database(self):
        data = self.owner.get("/api/admin/summary?tz=330").json()
        conn = self.shop.db()
        try:
            orders = conn.execute("SELECT COUNT(*), COALESCE(SUM(subtotal_paise),0) FROM orders "
                                  "WHERE status != 'cancelled'").fetchone()
            margin = conn.execute(
                "SELECT COALESCE(SUM(oi.quantity * (oi.buyer_price_paise - oi.seller_price_paise)),0) "
                "FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.status != 'cancelled'"
            ).fetchone()[0]
            placed = conn.execute("SELECT COUNT(*) FROM orders WHERE status = 'placed'").fetchone()[0]
        finally:
            conn.close()
        self.assertEqual(data["sales"]["orders"], orders[0])
        self.assertEqual(data["sales"]["goods_paise"], orders[1])
        self.assertEqual(data["sales"]["margin_paise"], margin)
        self.assertEqual(data["attention"]["placed"], placed)
        self.assertGreater(data["sales"]["margin_paise"], 0)
        self.assertEqual(sum(day["orders"] for day in data["chart"]) <= orders[0], True)
        self.assertEqual(data["global_margin_percent"], 10)

    def test_the_chart_has_fourteen_local_days_ending_today(self):
        data = self.owner.get("/api/admin/summary?tz=330").json()
        self.assertEqual(len(data["chart"]), 14)
        today = (datetime.now(timezone.utc) + timedelta(minutes=330)).date().isoformat()
        self.assertEqual(data["chart"][-1]["date"], today)
        days = [day["date"] for day in data["chart"]]
        self.assertEqual(days, sorted(days))
        for odd in ("abc", "99999", "-99999", ""):
            self.assertEqual(self.owner.get("/api/admin/summary?tz=" + odd).status, 200)

    def test_pulse_notices_new_orders(self):
        before = self.owner.get("/api/admin/pulse").json()
        buyer = self.shop.client()
        buyer.login("buyer@demo.local", seed.DEMO_PASSWORD)
        pid = self.shop.client().get("/api/catalog").json()["products"][0]["id"]
        placed = buyer.post("/api/orders", order_form([{"id": pid, "qty": 1}]))
        self.assertReply(placed, 201)
        after = self.owner.get("/api/admin/pulse").json()
        self.assertEqual(after["latest_order_id"], placed.json()["order"]["id"])
        self.assertEqual(after["placed"], before["placed"] + 1)
        self.assertEqual(after["open"], before["open"] + 1)


if __name__ == "__main__":
    unittest.main()
