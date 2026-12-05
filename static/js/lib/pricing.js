/*
  The owner's price calculator. These rules are the same as the ones the server
  uses (mm/pricing.py), so the price you preview is the price buyers pay.
  The tests compare the two on thousands of random prices.

  Money is whole paise. A margin is in basis points: 12.5% is 1250.
*/

export const MAX_MARGIN_BP = 20000;

/** What a buyer pays for an item. */
export function buyerPrice(sellerPaise, marginBp, roundUp = true) {
  const scaled = sellerPaise * (10000 + marginBp);
  if (roundUp) {
    const rupees = Math.floor(scaled / 1000000);
    const exact = scaled % 1000000 === 0;
    return (exact ? rupees : rupees + 1) * 100;
  }
  return Math.floor((scaled + 5000) / 10000);
}

/** The biggest margin (in basis points) that keeps the buyer price at or under the target. */
export function marginForPrice(sellerPaise, targetPaise) {
  if (sellerPaise <= 0) return 0;
  const bp = Math.floor(((targetPaise - sellerPaise) * 10000) / sellerPaise);
  return Math.max(0, Math.min(MAX_MARGIN_BP, bp));
}

/** 12.5 -> 1250, or null if the text is not a sensible percentage. */
export function percentToBp(text) {
  const clean = String(text).trim().replace(/%$/, "").trim();
  if (clean === "" || !/^\d+(\.\d{0,2})?$/.test(clean)) return null;
  const bp = Math.round(parseFloat(clean) * 100);
  return bp >= 0 && bp <= MAX_MARGIN_BP ? bp : null;
}

/** 1250 -> 12.5 */
export function bpToPercent(bp) {
  return Math.round(bp) / 100;
}

/** Which margin applies: the item's own, else its category's, else the shop-wide one. */
export function effectiveMargin(productBp, categoryBp, globalBp) {
  if (productBp !== null && productBp !== undefined) return [productBp, "product"];
  if (categoryBp !== null && categoryBp !== undefined) return [categoryBp, "category"];
  return [globalBp, "global"];
}

/** Delivery charge for a basket. Same rule as the server. */
export function deliveryFee(subtotalPaise, feePaise, freeAbovePaise) {
  if (subtotalPaise <= 0 || feePaise <= 0) return 0;
  if (freeAbovePaise > 0 && subtotalPaise >= freeAbovePaise) return 0;
  return feePaise;
}
