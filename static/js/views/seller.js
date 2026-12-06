/*
  The seller's pages: overview, my items, orders and earnings.
  The shared frame and menu live in lib/console.js.
*/

import { consoleView } from "../lib/console.js";
import { get } from "../lib/api.js";

export const tabs = [
  { key: "overview", label: "Overview", icon: "chart", load: () => import("./seller/overview.js") },
  { key: "items", label: "My items", icon: "box", load: () => import("./seller/items.js") },
  { key: "orders", label: "Orders", icon: "receipt", load: () => import("./seller/orders.js") },
  { key: "earnings", label: "Earnings", icon: "wallet", load: () => import("./seller/earnings.js") },
];

export const render = consoleView({
  base: "/seller",
  title: "Seller desk",
  who: (user) => user.shop_name || user.name,
  tabs,
  // Checked every 20 seconds: a growing number means a new order came in.
  async check() {
    const totals = await get("/api/seller/summary");
    return { badges: { orders: totals.open_orders }, stamp: totals.open_orders + totals.items_sold };
  },
  news: () => "You have a new order.",
  newsPath: "/seller/orders",
});
