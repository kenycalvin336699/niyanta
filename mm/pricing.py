"""
Pricing rules. This is the heart of the site: it turns the SELLER's price into
the BUYER's price by adding the OWNER's margin.

    Buyer price = Seller price + margin %

All money is whole paise (integers), never floats: Rs 125.50 is 12550.
Margins are whole "basis points": 12.5% is 1250. So there is no rounding
surprise anywhere, and the browser can do exactly the same sums.

Which margin applies? The most specific one wins:

    1. a margin set on the individual product
    2. otherwise a margin set on the product's category
    3. otherwise the global margin
"""

from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

MAX_PRICE_RUPEES = 10_000_000          # Rs 1 crore per unit is plenty
MAX_MARGIN_PERCENT = 200
MAX_MARGIN_BP = MAX_MARGIN_PERCENT * 100


# ---------------------------------------------------------------------------
# Reading numbers typed by people (used by the owner's settings forms)
# ---------------------------------------------------------------------------
def rupees_to_paise(text, allow_zero=False):
    """'125.50' -> 12550. Raises ValueError with a friendly message."""
    if isinstance(text, bool):
        raise ValueError("Enter the amount as a number, for example 125.50")
    try:
        value = Decimal(str(text).strip().replace(",", ""))
    except InvalidOperation:
        raise ValueError("Enter the amount as a number, for example 125.50")
    if not value.is_finite():
        raise ValueError("Enter the amount as a number, for example 125.50")
    if value < 0 or (value == 0 and not allow_zero):
        raise ValueError("The amount must be greater than zero")
    if value > MAX_PRICE_RUPEES:
        raise ValueError("The amount is too large")
    return int((value * 100).quantize(Decimal("1"), ROUND_HALF_UP))


def percent_to_bp(value, allow_blank=False):
    """12.5 or '12.5%' -> 1250. A blank gives None when allow_blank is True."""
    if value is None or (isinstance(value, str) and value.strip() == ""):
        if allow_blank:
            return None
        raise ValueError("Enter a margin percentage")
    if isinstance(value, bool):
        raise ValueError("Margin must be a number, for example 12.5")
    try:
        number = Decimal(str(value).strip().replace("%", ""))
    except InvalidOperation:
        raise ValueError("Margin must be a number, for example 12.5")
    if not number.is_finite():
        raise ValueError("Margin must be a number, for example 12.5")
    if number < 0 or number > MAX_MARGIN_PERCENT:
        raise ValueError("Margin must be between 0 and %d percent" % MAX_MARGIN_PERCENT)
    return int((number * 100).quantize(Decimal("1"), ROUND_HALF_UP))


def bp_to_percent(bp):
    """1250 -> 12.5   1000 -> 10   None -> None (for JSON)."""
    if bp is None:
        return None
    value = bp / 100
    return int(value) if value == int(value) else value


# ---------------------------------------------------------------------------
# The margin and the final price
# ---------------------------------------------------------------------------
def effective_margin(product_bp, category_bp, global_bp):
    """Pick the margin that applies. Returns (basis_points, source).

    `source` is "product", "category" or "global" so the owner can see where a
    margin came from.
    """
    if product_bp is not None:
        return product_bp, "product"
    if category_bp is not None:
        return category_bp, "category"
    return global_bp, "global"


def buyer_price_paise(seller_paise, margin_bp, round_up=True):
    """Seller price + margin = the price the buyer pays for one unit.

    round_up=True rounds UP to a whole rupee (Rs 118.20 becomes Rs 119), so
    rounding can never cost the owner money. False keeps paise.
    """
    raw = seller_paise * (10000 + margin_bp)          # paise x 10000
    if round_up:
        return -(-raw // 1_000_000) * 100             # ceiling to whole rupees
    return (raw + 5000) // 10000                      # nearest paise


def margin_bp_for_price(seller_paise, target_paise):
    """The biggest margin that does not push the buyer price above the target.

    Used by the owner's calculator ("I want buyers to pay Rs 437").
    """
    if seller_paise <= 0:
        return 0
    bp = ((target_paise - seller_paise) * 10000) // seller_paise
    return max(0, min(MAX_MARGIN_BP, bp))


# ---------------------------------------------------------------------------
# Delivery
# ---------------------------------------------------------------------------
def delivery_fee_paise(subtotal_paise, fee_paise, free_above_paise):
    """Delivery charge for an order.

    free_above_paise = 0 means "no free-delivery offer" (the fee always applies).
    fee_paise = 0 means delivery is always free.
    """
    if subtotal_paise <= 0:
        return 0
    if free_above_paise > 0 and subtotal_paise >= free_above_paise:
        return 0
    return fee_paise
