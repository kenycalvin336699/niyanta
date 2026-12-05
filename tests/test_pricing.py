"""Pricing and number-reading rules. No server needed."""

import json
import os
import random
import shutil
import subprocess
import tempfile
import unittest

from helpers import ROOT

from mm import pricing
from mm.util import format_money, format_rupees, indian_grouping, like_pattern


class BuyerPrice(unittest.TestCase):
    def test_round_up_to_a_whole_rupee(self):
        # Rs 380 + 8% = Rs 410.40 -> Rs 411
        self.assertEqual(pricing.buyer_price_paise(38000, 800, True), 41100)

    def test_exact_rupee_is_not_bumped(self):
        # Rs 100 + 10% = exactly Rs 110
        self.assertEqual(pricing.buyer_price_paise(10000, 1000, True), 11000)

    def test_keep_paise_when_not_rounding_up(self):
        self.assertEqual(pricing.buyer_price_paise(38000, 800, False), 41040)

    def test_zero_margin(self):
        self.assertEqual(pricing.buyer_price_paise(12345, 0, False), 12345)
        self.assertEqual(pricing.buyer_price_paise(12345, 0, True), 12400)

    def test_never_below_the_seller_price(self):
        rng = random.Random(1)
        for _ in range(2000):
            seller = rng.randint(1, 5_000_000)
            bp = rng.randint(0, pricing.MAX_MARGIN_BP)
            self.assertGreaterEqual(pricing.buyer_price_paise(seller, bp, True), seller)
            self.assertGreaterEqual(pricing.buyer_price_paise(seller, bp, False), seller)

    def test_round_up_is_always_whole_rupees(self):
        rng = random.Random(2)
        for _ in range(500):
            price = pricing.buyer_price_paise(rng.randint(1, 900000), rng.randint(0, 5000), True)
            self.assertEqual(price % 100, 0)


class Margins(unittest.TestCase):
    def test_most_specific_wins(self):
        self.assertEqual(pricing.effective_margin(500, 800, 1000), (500, "product"))
        self.assertEqual(pricing.effective_margin(None, 800, 1000), (800, "category"))
        self.assertEqual(pricing.effective_margin(None, None, 1000), (1000, "global"))

    def test_zero_is_a_real_margin(self):
        # A product margin of 0% must not fall through to the category.
        self.assertEqual(pricing.effective_margin(0, 800, 1000), (0, "product"))

    def test_target_price_calculator(self):
        bp = pricing.margin_bp_for_price(38000, 43700)
        self.assertEqual(bp, 1500)
        self.assertEqual(pricing.buyer_price_paise(38000, bp, True), 43700)

    def test_calculator_never_overshoots(self):
        rng = random.Random(3)
        for _ in range(1000):
            seller = rng.randint(100, 2_000_000)
            target = rng.randint(seller, seller * 3)
            bp = pricing.margin_bp_for_price(seller, target)
            self.assertLessEqual(pricing.buyer_price_paise(seller, bp, False), target)
            whole = target // 100 * 100
            if whole >= seller:
                bp = pricing.margin_bp_for_price(seller, whole)
                self.assertLessEqual(pricing.buyer_price_paise(seller, bp, True), whole)

    def test_calculator_is_never_negative(self):
        self.assertEqual(pricing.margin_bp_for_price(10000, 5000), 0)
        self.assertEqual(pricing.margin_bp_for_price(0, 5000), 0)


class Reading(unittest.TestCase):
    def test_rupees(self):
        self.assertEqual(pricing.rupees_to_paise("125.50"), 12550)
        self.assertEqual(pricing.rupees_to_paise("1,250"), 125000)
        self.assertEqual(pricing.rupees_to_paise(" 7 "), 700)
        self.assertEqual(pricing.rupees_to_paise("0", allow_zero=True), 0)

    def test_rupees_rejects_nonsense(self):
        for bad in ("", "abc", "-5", "0", "NaN", "Infinity", "1e400", "12.5.5", True, None):
            with self.assertRaises(ValueError, msg=repr(bad)):
                pricing.rupees_to_paise(bad)

    def test_percent(self):
        self.assertEqual(pricing.percent_to_bp(12.5), 1250)
        self.assertEqual(pricing.percent_to_bp("12.5%"), 1250)
        self.assertEqual(pricing.percent_to_bp("0"), 0)
        self.assertEqual(pricing.percent_to_bp(200), 20000)
        self.assertIsNone(pricing.percent_to_bp("", allow_blank=True))
        self.assertIsNone(pricing.percent_to_bp(None, allow_blank=True))

    def test_percent_rejects_nonsense(self):
        for bad in ("abc", -1, 200.01, "NaN", "Infinity", True, "", None):
            with self.assertRaises(ValueError, msg=repr(bad)):
                pricing.percent_to_bp(bad)

    def test_percent_round_trip(self):
        for bp in (0, 1, 50, 1000, 1250, 20000):
            self.assertEqual(pricing.percent_to_bp(pricing.bp_to_percent(bp)), bp)
        self.assertIsNone(pricing.bp_to_percent(None))
        self.assertEqual(pricing.bp_to_percent(1000), 10)
        self.assertIsInstance(pricing.bp_to_percent(1000), int)


class Delivery(unittest.TestCase):
    def test_fee_and_free_limit(self):
        self.assertEqual(pricing.delivery_fee_paise(0, 4000, 500000), 0)
        self.assertEqual(pricing.delivery_fee_paise(499999, 4000, 500000), 4000)
        self.assertEqual(pricing.delivery_fee_paise(500000, 4000, 500000), 0)

    def test_no_free_offer_when_limit_is_zero(self):
        self.assertEqual(pricing.delivery_fee_paise(9_000_000, 4000, 0), 4000)

    def test_always_free_when_fee_is_zero(self):
        self.assertEqual(pricing.delivery_fee_paise(100, 0, 500000), 0)


class TextFormats(unittest.TestCase):
    def test_indian_grouping(self):
        self.assertEqual(indian_grouping(999), "999")
        self.assertEqual(indian_grouping(1000), "1,000")
        self.assertEqual(indian_grouping(123456), "1,23,456")
        self.assertEqual(indian_grouping(12500000), "1,25,00,000")

    def test_money(self):
        self.assertEqual(format_money(1250000), "Rs 12,500")
        self.assertEqual(format_money(12550), "Rs 125.50")
        self.assertEqual(format_money(5), "Rs 0.05")
        self.assertEqual(format_money(-12550), "-Rs 125.50")

    def test_like_pattern_escapes_wildcards(self):
        self.assertEqual(like_pattern("50%_off"), "%50\\%\\_off%")
        self.assertEqual(like_pattern("a\\b"), "%a\\\\b%")


# ---------------------------------------------------------------------------
# The website does the same sums as the server, so the price shown while the
# owner types is the price buyers pay. This runs the website's own files in
# Node.js when it is installed (it is not needed to run the shop).
# ---------------------------------------------------------------------------
JS_CHECK = """
import { readFileSync } from "node:fs";
import { buyerPrice, marginForPrice, percentToBp, deliveryFee, effectiveMargin } from "./pricing.mjs";
import { money, groupIndian } from "./format.mjs";
const cases = JSON.parse(readFileSync(process.argv[2], "utf8"));
const out = {
  buyer: cases.buyer.map(([s, m, r]) => buyerPrice(s, m, r)),
  margin: cases.margin.map(([s, t]) => marginForPrice(s, t)),
  percent: cases.percent.map((text) => percentToBp(text)),
  delivery: cases.delivery.map(([a, f, b]) => deliveryFee(a, f, b)),
  money: cases.money.map((p) => money(p)),
  group: cases.group.map((n) => groupIndian(n)),
  effective: cases.effective.map(([p, c, g]) => effectiveMargin(p, c, g)),
};
process.stdout.write(JSON.stringify(out));
"""


@unittest.skipUnless(shutil.which("node"), "Node.js is not installed, so the website's sums were not compared")
class WebsiteMatchesServer(unittest.TestCase):
    def test_same_answers_on_thousands_of_random_values(self):
        rng = random.Random(2026)
        lib = os.path.join(ROOT, "static", "js", "lib")
        cases = {"buyer": [], "margin": [], "percent": [], "delivery": [], "money": [], "group": [], "effective": []}

        for seller in (1, 2, 99, 100, 101, 12345, 999999, 1_000_000_000):          # awkward prices
            for margin in (0, 1, 99, 250, 1250, 20000):
                for round_up in (True, False):
                    cases["buyer"].append([seller, margin, round_up])
        for _ in range(4000):
            cases["buyer"].append([rng.choice([rng.randint(1, 500), rng.randint(1, 10 ** 9)]),
                                   rng.randint(0, 20000), rng.random() < 0.7])
            seller = rng.choice([rng.randint(1, 500), rng.randint(1, 10 ** 9)])
            cases["margin"].append([seller, rng.randint(0, 3 * seller)])
        for hundredths in range(0, 20001, 7):
            cases["percent"].append("%d.%02d" % divmod(hundredths, 100))
        cases["percent"] += ["12", "12.5", "0", "200", "200.00", "", "abc", "-1", "200.01", "12.345", "1e1", "5%", "5%%"]
        for _ in range(3000):
            cases["delivery"].append([rng.randint(-100, 2_000_000), rng.choice([0, 4000, rng.randint(0, 20000)]),
                                      rng.choice([0, 19900, 500000, rng.randint(0, 2_000_000)])])
        for subtotal in (19899, 19900, 19901, 499999, 500000, 500001):               # right at the free line
            cases["delivery"].append([subtotal, 4000, 19900])
            cases["delivery"].append([subtotal, 4000, 500000])
        for _ in range(3000):
            paise = rng.choice([rng.randint(0, 1000), rng.randint(0, 10 ** 7), rng.randint(0, 10 ** 12)])
            cases["money"].append(paise)
            cases["group"].append(paise)
        cases["effective"] = [[None, None, 1000], [500, None, 1000], [None, 800, 1000], [0, 800, 1000], [0, 0, 0]]

        with tempfile.TemporaryDirectory() as folder:
            for name in ("pricing", "format"):                                       # Node wants .mjs for modules
                shutil.copyfile(os.path.join(lib, name + ".js"), os.path.join(folder, name + ".mjs"))
            with open(os.path.join(folder, "check.mjs"), "w", encoding="utf-8") as handle:
                handle.write(JS_CHECK)
            with open(os.path.join(folder, "cases.json"), "w", encoding="utf-8") as handle:
                json.dump(cases, handle)
            done = subprocess.run(["node", "check.mjs", "cases.json"], cwd=folder, capture_output=True,
                                  text=True, timeout=120)
        self.assertEqual(done.returncode, 0, done.stderr[:500])
        got = json.loads(done.stdout)

        want = {
            "buyer": [pricing.buyer_price_paise(*case) for case in cases["buyer"]],
            "margin": [pricing.margin_bp_for_price(*case) for case in cases["margin"]],
            "delivery": [pricing.delivery_fee_paise(*case) for case in cases["delivery"]],
            "money": [format_rupees(p) for p in cases["money"]],
            "group": [indian_grouping(n) for n in cases["group"]],
            "effective": [list(pricing.effective_margin(*case)) for case in cases["effective"]],
        }
        for key, expected in want.items():
            for case, a, b in zip(cases[key], got[key], expected):
                self.assertEqual(a, b, "%s %r" % (key, case))

        # Whatever the website accepts as a percentage must mean the same to the server.
        # (The website is stricter: it refuses things the server would round or reinterpret.)
        for text, bp in zip(cases["percent"], got["percent"]):
            if bp is not None:
                self.assertEqual(bp, pricing.percent_to_bp(text), text)
        for text in ("", "abc", "-1", "200.01", "12.345", "1e1", "5%%"):
            self.assertIsNone(got["percent"][cases["percent"].index(text)], text)


if __name__ == "__main__":
    unittest.main()
