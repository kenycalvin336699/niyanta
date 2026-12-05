"""
Money owed to sellers.

A seller is paid for DELIVERED orders, at the price the seller asked for.
Cancelled orders are never paid. The owner records each payment, so:

    due = delivered earnings - payments made so far
"""


def empty_totals():
    return {"earned_paise": 0, "delivered_paise": 0, "pending_paise": 0,
            "paid_paise": 0, "due_paise": 0, "items_sold": 0, "open_orders": 0}


def seller_totals(conn, seller_id=None):
    """Totals for one seller (dict) or, with seller_id=None, for every seller
    that has sales or payments ({seller_id: dict})."""
    where = "WHERE oi.seller_id = ?" if seller_id is not None else ""
    params = (seller_id,) if seller_id is not None else ()
    rows = conn.execute(
        """SELECT oi.seller_id AS seller_id,
                  COALESCE(SUM(CASE WHEN o.status != 'cancelled'
                                    THEN oi.quantity * oi.seller_price_paise END), 0) AS earned,
                  COALESCE(SUM(CASE WHEN o.status = 'delivered'
                                    THEN oi.quantity * oi.seller_price_paise END), 0) AS delivered,
                  COALESCE(SUM(CASE WHEN o.status != 'cancelled' THEN oi.quantity END), 0) AS items,
                  COUNT(DISTINCT CASE WHEN o.status IN ('placed', 'confirmed', 'out_for_delivery')
                                      THEN o.id END) AS open_orders
           FROM order_items oi JOIN orders o ON o.id = oi.order_id
           %s GROUP BY oi.seller_id""" % where, params)

    result = {}
    for row in rows:
        totals = empty_totals()
        totals["earned_paise"] = row["earned"]
        totals["delivered_paise"] = row["delivered"]
        totals["pending_paise"] = row["earned"] - row["delivered"]
        totals["items_sold"] = row["items"]
        totals["open_orders"] = row["open_orders"]
        result[row["seller_id"]] = totals

    pay_where = "WHERE seller_id = ?" if seller_id is not None else ""
    for row in conn.execute(
            "SELECT seller_id, COALESCE(SUM(amount_paise), 0) AS paid FROM payouts %s "
            "GROUP BY seller_id" % pay_where, params):
        totals = result.setdefault(row["seller_id"], empty_totals())
        totals["paid_paise"] = row["paid"]

    for totals in result.values():
        totals["due_paise"] = max(0, totals["delivered_paise"] - totals["paid_paise"])

    if seller_id is not None:
        return result.get(seller_id, empty_totals())
    return result
