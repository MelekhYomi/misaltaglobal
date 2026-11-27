/* Misalta Trade X — scheduled price crawler.
   POST/GET /api/trade/crawl?commodity=cocoa
   Runs every enabled source (admin toggles in KV `trade:sources:<c>`),
   stores parsed rows + raw under `trade:crawled:<c>`, appends history.
   Writes an honest run log `trade:crawl-log:<c>`.
   Protected by CRON_SECRET (Vercel cron sends `Authorization: Bearer <CRON_SECRET>`)
   when CRON_SECRET is set. Never fabricates rows. */
import { kvGet, kvSet, kvPushList, dbConfigured } from "../../lib/trade-db.mjs";
import { SOURCES, crawlSource, readSeedPrices } from "../../lib/trade-sources.mjs";

const K = {
  crawled: c => `trade:crawled:${c}`,
  history: c => `trade:history:${c}`,
  log: c => `trade:crawl-log:${c}`,
  sources: c => `trade:sources:${c}`
};

export default async function handler(req, res) {
  const secret = process.env.CRON_SECRET || "";
  if (secret) {
    const auth = req.headers.authorization || "";
    if (auth !== `Bearer ${secret}`) { res.status(401).json({ error: "unauthorized" }); return; }
  }
  const url = new URL(req.url, "http://localhost");
  const commodity = (url.searchParams.get("commodity") || "cocoa").toLowerCase();

  const seed = readSeedPrices() || {};
  const adminSources = (await kvGet(K.sources(commodity))) || {};
  const runAt = new Date().toISOString();
  const results = [];

  for (const id of Object.keys(SOURCES)) {
    if (id === "admin") continue;
    const seedOn = seed.sources?.[id]?.enabled ?? SOURCES[id].defaultEnabled;
    const enabled = adminSources[id]?.enabled ?? seedOn;
    if (!enabled) { results.push({ source: id, skipped: true, reason: "disabled in admin" }); continue; }
    const r = await crawlSource(id, commodity);
    results.push({ source: id, ok: r.ok, error: r.error || null, rowsAdded: r.rows?.length || 0, note: r.note || null });
    if (r.ok && r.rows?.length) {
      const existing = ((await kvGet(K.crawled(commodity))) || []).filter(x => x.source !== id);
      await kvSet(K.crawled(commodity), [...existing, ...r.rows]);
      await kvPushList(K.history(commodity), { runAt, source: id, rows: r.rows }, 2000);
    }
  }

  const logEntry = { runAt, commodity, dbConfigured, results };
  await kvPushList(K.log(commodity), logEntry, 200);

  res.status(200).json({ ok: true, ...logEntry, honestyNote: "Sources that are unreachable, unlicensed, or not configured return ok:false; no prices are invented." });
}
