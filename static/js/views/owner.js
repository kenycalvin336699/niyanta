/*
  The owner's pages: overview, orders, items and prices, margins, sellers and
  payouts, people, and settings. The shared frame and menu live in lib/console.js.
*/

import { consoleView } from "../lib/console.js";
import { get } from "../lib/api.js";

export const tabs = [
  { key: "overview", label: "Overview", icon: "chart", load: () => import("./owner/overview.js") },
  { key: "orders", label: "Orders", icon: "receipt", load: () => import("./owner/orders.js") },
  { key: "items", label: "Items & prices", icon: "box", load: () => import("./owner/items.js") },
  { key: "margins", label: "Margins", icon: "percent", load: () => import("./owner/margins.js") },
  { key: "sellers", label: "Sellers & payouts", icon: "wallet", load: () => import("./owner/sellers.js") },
  { key: "people", label: "People", icon: "users", load: () => import("./owner/people.js") },
  { key: "settings", label: "Settings", icon: "sliders", load: () => import("./owner/settings.js") },
];

export const render = consoleView({
  base: "/owner",
  title: "Owner console",
  who: (user) => user.name,
  tabs,
  // Checked every 20 seconds: a higher order number means a new order came in.
  async check() {
    const pulse = await get("/api/admin/pulse");
    return { badges: { orders: pulse.placed }, stamp: pulse.latest_order_id };
  },
  news: () => "A new order just came in.",
  newsPath: "/owner/orders?status=placed",
});
