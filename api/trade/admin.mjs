/* Misalta Trade X — admin API.
   Auth: header `x-admin-token` == env ADMIN_TOKEN. 501 if unset.
   GET  /api/trade/admin?collection=...
   PUT  /api/trade/admin?collection=...&key=...   body = JSON value
   DELETE /api/trade/admin?collection=...&key=...
   Collections are plain KV keys under trade:* ; convenient named
   collections: commodities, prices, crawled, sources, seed,
   countries, news, board, pages, enquiries, settings, payment,
   paystack-events. Requires a provisioned KV store to persist. */
import { kvGet, kvSet, kvKeys, dbConfigured } from "../../lib/trade-db.mjs";

const COLLECTION_KEYS = {
  commodities: "trade:commodities",
  news: "trade:news",
  board: "trade:board",
  pages: "trade:pages",
  enquiries: "trade:enquiries",
  settings: "trade:settings",
  payment: "trade:settings:payment",
  "paystack-events": "trade:paystack:events",
  sources: c => `trade:sources:${c}`,
  prices: c => `trade:prices:${c}`,
  crawled: c => `trade:crawled:${c}`,
  seed: c => `trade:seed:${c}`,
  countries: c => `trade:countries:${c}`
};

function keyFor(collection, key, commodity) {
  const base = COLLECTION_KEYS[collection] || `trade:${collection}`;
  const b = typeof base === "function" ? base(commodity || "cocoa") : base;
  return key ? `${b}:${key}` : b;
}

export default async function handler(req, res) {
  const token = process.env.ADMIN_TOKEN || "";
  if (!token) { res.status(501).json({ ok: false, error: "ADMIN_TOKEN not configured; admin disabled" }); return; }
  if ((req.headers["x-admin-token"] || "") !== token) { res.status(401).json({ ok: false, error: "unauthorized" }); return; }

  const url = new URL(req.url, "http://localhost");
  const collection = url.searchParams.get("collection") || "";
  const key = url.searchParams.get("key") || "";
  const commodity = (url.searchParams.get("commodity") || "cocoa").toLowerCase();
  if (!collection) { res.status(400).json({ ok: false, error: "collection required" }); return; }
  const kvKey = keyFor(collection, key, commodity);

  try {
    if (req.method === "GET") {
      if (!key) {
        const keys = await kvKeys(kvKey);
        const items = await Promise.all(keys.map(async k => ({ key: k, value: await kvGet(k) })));
        res.status(200).json({ ok: true, dbConfigured, collection, items, base: await kvGet(kvKey) });
      } else {
        res.status(200).json({ ok: true, dbConfigured, collection, key, value: await kvGet(kvKey) });
      }
      return;
    }
    if (req.method === "PUT" || req.method === "POST") {
      let body = req.body; if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = null; } }
      const r = await kvSet(kvKey, body);
      res.status(r.persisted ? 200 : 501).json({ ok: r.ok, persisted: r.persisted, dbConfigured, kvKey, error: r.error || (dbConfigured ? null : "no KV store provisioned; nothing persisted") });
      return;
    }
    if (req.method === "DELETE") {
      // no delete in abstraction; set null
      const r = await kvSet(kvKey, null);
      res.status(200).json({ ok: r.ok, persisted: r.persisted, note: "set to null" }); return;
    }
    res.status(405).json({ ok: false, error: "method not allowed" });
  } catch (e) { res.status(500).json({ ok: false, error: String(e?.message || e) }); }
}
